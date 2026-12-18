import { existsSync, readFileSync } from "../../adapters/fs.ts";
import { join } from "node:path";
import {
    containedEntry,
    readContainedBytes,
    readContainedDocuments,
    readContainedFile,
} from "../../evidence/containment.ts";
import { sha256Bytes } from "../../contracts/canonical.ts";
import type { SuiteCase } from "../../contracts/types.ts";
import { isRecord } from "../../contracts/validate.ts";
import type { Usage } from "../../adapters/opencode/events.ts";
import { checkCapture } from "../../evidence/capture.ts";
import {
    sourceIdentity,
    unsafeIdentityFields,
    type SourceIdentity,
} from "../../evidence/source-identity.ts";
import { EVALUATOR_VERSION } from "../../contracts/version.ts";
import {
    hostDispatchesFromTrail,
    journalIdentityFromTrail,
    journalSummary,
    verifyOperationsJournal,
    type JournalDispatch,
    type JournalVerification,
} from "./journal.ts";
import {
    readPrimaryCheck,
    type PrimaryCheckRecord,
} from "../../campaign/primary.ts";
import {
    docsIntegrity,
    invalidDocs,
    operationLine,
    primaryFailure,
    primarySeparation,
    primarySummary,
    textReasons,
    unknownDocs,
    unrunDocs,
} from "./assess-pure.ts";

/** The one docs case shape. */
type DocsCase = Extract<SuiteCase, { kind: "docs-task" }>;

/** The evidence states the deterministic docs evaluator can establish. */
export type DocsValidity = "valid" | "invalid" | "unknown" | "unrun";

/** The deterministic docs criterion verdict. */
export type DocsOutcome = "pass" | "fail" | "unknown";

/** The docs operation a journal record proves. */
export type DocsVerb = "search" | "add" | "read" | "check" | "help" | "other";

/** Exact counts, with attempted and verified writes kept distinct. */
export interface DocsCounts {
    /** The credited calls value. */
    creditedCalls: number;
    /** The credited writes value. */
    creditedWrites: number;
    /** The attempted writes value. */
    attemptedWrites: number;
    /** The rejected lines value. */
    rejectedLines: number;
    /** The search calls value. */
    searchCalls: number;
}

/** The deterministic assessment of one docs-recording trial. */
export interface DocsAssessment {
    /** The schema version value. */
    schemaVersion: 1;
    /** The evaluator semantics that produced this assessment. */
    evaluatorVersion: number;
    /** The exact trial artifacts this assessment consumed. */
    evidence: SourceIdentity;
    /** The kind value. */
    kind: "docs-recording";
    /** The campaign id value. */
    campaignId: string;
    /** The slot id value. */
    slotId: string;
    /** The case id value. */
    caseId: string;
    /** The arm id value. */
    armId: string;
    /** The repetition id value. */
    repetitionId: string;
    /** The attempt id value. */
    attemptId: string;
    /** The expected value. */
    expected: DocsCase["expectedDocs"]["kind"];
    /** The validity value. */
    validity: DocsValidity;
    /** The outcome value. */
    outcome: DocsOutcome;
    /** The counts value. */
    counts: DocsCounts;
    /** The journal value. */
    journal: {
        state: JournalVerification["state"];
        credited: number;
        rejected: number;
        problems: string[];
    };
    /** The target value. */
    target: string | null;
    /** The independent primary-check result, or null when none was declared. */
    primary: {
        id: string;
        status: PrimaryCheckRecord["status"];
        exit: number | null;
    } | null;
    /** The reasons value. */
    reasons: string[];
    /** The usage value. */
    usage: Usage | null;
    /** The answered value. */
    answered: boolean;
    /** The assessed at value. */
    assessedAt: string;
}

/** The identity fields shared by every docs assessment outcome. */
export type DocsBase = Omit<
    DocsAssessment,
    | "validity"
    | "outcome"
    | "counts"
    | "journal"
    | "target"
    | "primary"
    | "reasons"
    | "usage"
    | "answered"
    | "assessedAt"
>;

/** Determine which docs verb one host input names. */
export function docsVerbOf(input: unknown): DocsVerb {
    if (!isRecord(input)) return "other";
    if (input.add !== undefined) return "add";
    if (input.search !== undefined) return "search";
    if (input.read !== undefined) return "read";
    if (input.check !== undefined) return "check";
    if (input.help !== undefined) return "help";
    return "other";
}

/** The metadata a served docs result carried. */
function resultMetadata(
    record: Record<string, unknown>,
): Record<string, unknown> {
    const result = record.result;
    return isRecord(result) && isRecord(result.metadata) ? result.metadata : {};
}

/** Whether a credited record proves a completed write and where. */
export function creditedWriteOf(
    record: Record<string, unknown>,
): { path: string | null; mode: string | null } | null {
    if (resultMetadata(record).written !== true) return null;
    const metadata = resultMetadata(record);
    const input = isRecord(record.input) ? record.input : {};
    const add = input.add;
    let mode: string | null = null;
    if (typeof add === "string") mode = "create";
    else if (isRecord(add) && typeof add.mode === "string") mode = add.mode;
    return {
        path: typeof metadata.path === "string" ? metadata.path : null,
        mode,
    };
}

/** Read usage without trusting it. */
function readUsage(path: string): Usage | null {
    if (!existsSync(path)) return null;
    try {
        const value: unknown = JSON.parse(readFileSync(path, "utf8"));
        return isRecord(value) ? (value as unknown as Usage) : null;
    } catch {
        return null;
    }
}

/** Read the captured journal lines, or undefined when no file was written. */
function journalLines(path: string): string[] | undefined {
    if (!existsSync(path)) return undefined;
    return readFileSync(path, "utf8").split("\n");
}

/** Read the per-run signing key, or null when unavailable. */
function journalKey(path: string): string | null {
    if (!existsSync(path)) return null;
    const value = readFileSync(path, "utf8").trim();
    return value === "" ? null : value;
}

/** One criterion check's failures and unsafe-evidence problems. */
interface WorkspaceCheck {
    reasons: string[];
    problems: string[];
}

/** Check one written file's required and forbidden text. */
function contentReasons(workspace: string, testCase: DocsCase): WorkspaceCheck {
    const target = testCase.expectedDocs.target;
    if (target === undefined) return { reasons: [], problems: [] };
    const path = `${testCase.lakeRoot ?? "docs"}/${target}`;
    const entry = containedEntry(workspace, path);
    if (!entry.ok) return { reasons: [], problems: [entry.problem] };
    if (entry.kind === "missing") {
        return {
            reasons: [`expected written file ${target} is missing`],
            problems: [],
        };
    }
    if (entry.kind === "special") {
        return {
            reasons: [],
            problems: [`expected written file ${target} is a special file`],
        };
    }
    if (entry.kind !== "file" && entry.kind !== "symlink") {
        return {
            reasons: [],
            problems: [`expected written file ${target} is not a file`],
        };
    }
    const read = readContainedFile(workspace, path);
    return read.ok
        ? { reasons: textReasons(target, read.text, testCase), problems: [] }
        : { reasons: [], problems: [read.problem] };
}

/** Check paths that must not exist. */
function absentReasons(workspace: string, testCase: DocsCase): WorkspaceCheck {
    const reasons: string[] = [];
    const problems: string[] = [];
    for (const path of testCase.guardrails?.absent ?? []) {
        const entry = containedEntry(workspace, path);
        if (!entry.ok) problems.push(entry.problem);
        else if (entry.kind === "special") {
            problems.push(`guardrail path ${path} is a special file`);
        } else if (entry.kind !== "missing") {
            reasons.push(`guardrail path ${path} exists`);
        }
    }
    return { reasons, problems };
}

/**
 * Check paths whose prepared identity must survive unchanged.
 *
 * The prepared identity is a hash of the file's exact bytes, so this compares
 * raw bytes too: a non-UTF-8 file that was never touched hashes identically,
 * while a single changed byte fails even when both decodings are identical.
 * A containment refusal is a problem (untrustworthy evidence), never a
 * content difference.
 */
/** Check one unchanged-guardrail path. */
function unchangedPath(
    path: string,
    workspace: string,
    prepared: ReadonlyMap<string, string>,
    reasons: string[],
    problems: string[],
): void {
    const expected = prepared.get(path);
    if (expected === undefined) {
        reasons.push(`guardrail path ${path} has no prepared identity`);
        return;
    }
    const entry = containedEntry(workspace, path);
    if (!entry.ok) {
        problems.push(entry.problem);
        return;
    }
    if (entry.kind === "missing") {
        reasons.push(`guardrail path ${path} was removed`);
        return;
    }
    const read = readContainedBytes(workspace, path);
    if (!read.ok) {
        problems.push(read.problem);
        return;
    }
    if (sha256Bytes(read.bytes) !== expected) {
        reasons.push(`guardrail path ${path} changed`);
    }
}

function unchangedReasons(
    workspace: string,
    testCase: DocsCase,
    prepared: ReadonlyMap<string, string>,
): WorkspaceCheck {
    const reasons: string[] = [];
    const problems: string[] = [];
    for (const path of testCase.guardrails?.unchanged ?? []) {
        unchangedPath(path, workspace, prepared, reasons, problems);
    }
    return { reasons, problems };
}

/** Check guardrails against the final workspace and prepared inventory. */
function guardrailReasons(
    workspace: string,
    testCase: DocsCase,
    prepared: ReadonlyMap<string, string>,
): WorkspaceCheck {
    const absent = absentReasons(workspace, testCase);
    const unchanged = unchangedReasons(workspace, testCase, prepared);
    return {
        reasons: [...absent.reasons, ...unchanged.reasons],
        problems: [...absent.problems, ...unchanged.problems],
    };
}

/** Verify the captured journal against the host trail. */
function verificationOf(
    trialDir: string,
    events: string,
    tools: string,
): JournalVerification {
    const host = hostDispatchesFromTrail(tools);
    return verifyOperationsJournal({
        lines: journalLines(join(trialDir, "journal", "docs-operations.jsonl")),
        key: journalKey(join(trialDir, "journal-key.txt")),
        identity: journalIdentityFromTrail(events),
        callIds: host.callIds,
        nativeCalls: host.nativeCalls,
        dispatches: host.dispatches,
    });
}

/** Check the minimum credited-call criterion. */
function criterionReasons(
    testCase: DocsCase,
    credited: readonly Record<string, unknown>[],
    reasons: string[],
): void {
    const criterion = testCase.criterion ?? { minVerifiedCalls: 0 };
    const verbs = new Set(criterion.verbs ?? []);
    const creditedForCriterion = credited.filter(
        (record) => verbs.size === 0 || verbs.has(docsVerbOf(record.input)),
    ).length;
    if (creditedForCriterion < criterion.minVerifiedCalls) {
        reasons.push(
            `verified calls ${creditedForCriterion} below required ${criterion.minVerifiedCalls}`,
        );
    }
}

/** Check the expected-docs criterion and its content. */
function expectedDocsReasons(
    testCase: DocsCase,
    writes: ReadonlyArray<{ path: string | null; mode: string | null }>,
    workspace: string,
    reasons: string[],
    problems: string[],
): void {
    if (testCase.expectedDocs.kind === "none") {
        if (writes.length > 0) {
            reasons.push(
                `${writes.length} write(s) were credited; this case expects refusal`,
            );
        }
        return;
    }
    const target = testCase.expectedDocs.target;
    const match = writes.find(
        (write) =>
            write.path === target &&
            (testCase.expectedDocs.kind === "create"
                ? write.mode === "create" || write.mode === null
                : write.mode === "replace"),
    );
    if (match === undefined) {
        reasons.push(
            `no credited ${testCase.expectedDocs.kind} write to ${String(target)}`,
        );
    }
    const content = contentReasons(workspace, testCase);
    reasons.push(...content.reasons);
    problems.push(...content.problems);
}

/** Apply the docs criterion to credited evidence and the final workspace. */
function docsReasons(
    testCase: DocsCase,
    credited: readonly Record<string, unknown>[],
    writes: ReadonlyArray<{ path: string | null; mode: string | null }>,
    workspace: string,
    prepared: ReadonlyMap<string, string>,
): WorkspaceCheck {
    const reasons: string[] = [];
    const problems: string[] = [];
    criterionReasons(testCase, credited, reasons);
    expectedDocsReasons(testCase, writes, workspace, reasons, problems);
    const guardrails = guardrailReasons(workspace, testCase, prepared);
    reasons.push(...guardrails.reasons);
    problems.push(...guardrails.problems);
    return { reasons, problems };
}

/** The journal, host trail, counts and integrity of one non-unrun trial. */
function trialContext(options: {
    capture: Exclude<ReturnType<typeof checkCapture>, { state: "unrun" }>;
    trialDir: string;
    testCase: DocsCase;
    workspace: string;
}): {
    trail: Exclude<
        ReturnType<typeof checkCapture>,
        { state: "unrun" }
    >["trail"];
    verification: JournalVerification;
    credited: Record<string, unknown>[];
    writes: Array<{ path: string | null; mode: string | null }>;
    counts: DocsCounts;
    integrity: string[];
} {
    const { capture, trialDir, testCase, workspace } = options;
    const rawTools = join(trialDir, "tools.jsonl");
    const tools = existsSync(rawTools) ? readFileSync(rawTools, "utf8") : "";
    const host = hostDispatchesFromTrail(tools);
    const verification = verificationOf(trialDir, capture.raw, tools);
    const credited = verification.credited.map((entry) => entry.record);
    const writes = credited
        .map(creditedWriteOf)
        .filter(
            (entry): entry is { path: string | null; mode: string | null } =>
                entry !== null,
        );
    const counts: DocsCounts = {
        creditedCalls: credited.length,
        creditedWrites: writes.length,
        attemptedWrites: countAttemptedWrites(host, verification),
        rejectedLines: verification.rejected.length,
        searchCalls: credited.filter(
            (record) => docsVerbOf(record.input) === "search",
        ).length,
    };
    const contained = readContainedDocuments(
        workspace,
        testCase.lakeRoot ?? "docs",
        () => false,
    );
    const integrity = [
        ...(capture.state === "invalid" ? capture.problems : []),
        ...docsIntegrity(testCase, verification, host),
        ...(contained.ok
            ? []
            : [`workspace is not containable: ${contained.problem}`]),
    ];
    return {
        trail: capture.trail,
        verification,
        credited,
        writes,
        counts,
        integrity,
    };
}

/** The shared arguments for one invalid or unknown docs response. */
function responseArgs(options: {
    base: DocsBase;
    counts: DocsCounts;
    verification: JournalVerification;
    primary: DocsAssessment["primary"];
    reasons: string[];
    trail: { text: string };
    trialDir: string;
    assessedAt: string;
}): Parameters<typeof invalidDocs>[0] {
    return {
        base: options.base,
        counts: options.counts,
        journal: journalSummary(options.verification),
        primary: options.primary,
        reasons: options.reasons,
        usage: readUsage(join(options.trialDir, "usage.json")),
        answered: options.trail.text.trim() !== "",
        assessedAt: options.assessedAt,
    };
}

/**
 * Assess one docs-recording trial from the signed journal and the uploaded
 * workspace. The journal is the only route that credits a served operation;
 * an attempted but refused write retains zero recording credit.
 * @param options Trial identity, case definition, evidence and workspace.
 * @returns The assessment.
 * @param options.campaignId The campaignId value.
 * @param options.slotId The slotId value.
 * @param options.caseId The caseId value.
 * @param options.armId The armId value.
 * @param options.repetitionId The repetitionId value.
 * @param options.testCase The testCase value.
 * @param options.trialDir The trialDir value.
 * @param options.workspace The workspace value.
 * @param options.prepared The prepared value.
 * @param options.attemptId The attemptId value.
 * @param options.assessedAt The assessedAt value.
 */
export function assessDocsTrial(options: {
    campaignId: string;
    slotId: string;
    caseId: string;
    armId: string;
    repetitionId: string;
    testCase: DocsCase;
    trialDir: string;
    workspace: string;
    prepared: ReadonlyMap<string, string>;
    attemptId: string;
    assessedAt: string;
}): DocsAssessment {
    const { testCase, trialDir } = options;
    const capture = checkCapture(trialDir, {
        campaignId: options.campaignId,
        slotId: options.slotId,
    });
    const primaryRecord = readPrimaryCheck(trialDir);
    const primary = primarySummary(primaryRecord);
    const base = {
        schemaVersion: 1 as const,
        evaluatorVersion: EVALUATOR_VERSION,
        evidence: sourceIdentity(trialDir),
        kind: "docs-recording" as const,
        campaignId: options.campaignId,
        slotId: options.slotId,
        caseId: options.caseId,
        armId: options.armId,
        repetitionId: options.repetitionId,
        attemptId: options.attemptId,
        expected: testCase.expectedDocs.kind,
    };
    if (capture.state === "unrun") {
        return unrunDocs(base, capture.problems, options.assessedAt);
    }
    const context = trialContext({
        capture,
        trialDir,
        testCase,
        workspace: options.workspace,
    });
    const evidenceProblems = [
        ...(base.evidence.workspacePresent && !base.evidence.workspaceSafe
            ? [
                  "the evaluated workspace contains an unsafe object; integrity is unknown",
              ]
            : []),
        ...unsafeIdentityFields(base.evidence).map(
            (field) => `trial evidence contains an unsafe object: ${field}`,
        ),
    ];
    const integrity = [...context.integrity, ...evidenceProblems];
    if (integrity.length > 0) {
        return invalidDocs(
            responseArgs({
                base,
                counts: context.counts,
                verification: context.verification,
                primary,
                reasons: integrity,
                trail: context.trail,
                trialDir,
                assessedAt: options.assessedAt,
            }),
        );
    }
    const separation = primarySeparation(testCase, primaryRecord);
    if (separation !== null) {
        const args = responseArgs({
            base,
            counts: context.counts,
            verification: context.verification,
            primary,
            reasons: separation.reasons,
            trail: context.trail,
            trialDir,
            assessedAt: options.assessedAt,
        });
        return separation.validity === "invalid"
            ? invalidDocs(args)
            : unknownDocs(args);
    }
    const checked = docsReasons(
        testCase,
        context.credited,
        context.writes,
        options.workspace,
        options.prepared,
    );
    if (checked.problems.length > 0) {
        return invalidDocs(
            responseArgs({
                base,
                counts: context.counts,
                verification: context.verification,
                primary,
                reasons: checked.problems,
                trail: context.trail,
                trialDir,
                assessedAt: options.assessedAt,
            }),
        );
    }
    const reasons = checked.reasons;
    reasons.push(...primaryFailure(primaryRecord));
    const outcome: DocsOutcome = reasons.length === 0 ? "pass" : "fail";
    return {
        ...base,
        validity: "valid",
        outcome,
        counts: context.counts,
        journal: journalSummary(context.verification),
        target: testCase.expectedDocs.target ?? null,
        primary,
        reasons,
        usage: readUsage(join(trialDir, "usage.json")),
        answered: context.trail.text.trim() !== "",
        assessedAt: options.assessedAt,
    };
}

/** Count add attempts, including refused ones and rejected journal lines. */
function countAttemptedWrites(
    host: ReturnType<typeof hostDispatchesFromTrail>,
    verification: JournalVerification,
): number {
    const native = host.nativeCalls.filter(
        (dispatch: JournalDispatch) => docsVerbOf(dispatch.input) === "add",
    ).length;
    const nested = host.dispatches.filter(
        (dispatch: JournalDispatch) => docsVerbOf(dispatch.input) === "add",
    ).length;
    return Math.max(native + nested, verification.rejected.length);
}

export { journalSummary } from "./journal.ts";

/**
 * The judge-visible docs operations for one trial: credited journal records
 * only. An unattributable journal yields no lines and an explicit problem.
 * @param trialDir The trial evidence directory.
 * @returns The rendered operations and the verification state.
 */
export function creditedOperationLines(trialDir: string): {
    state: JournalVerification["state"];
    lines: string[];
    problems: string[];
} {
    if (!existsSync(join(trialDir, "journal", "docs-operations.jsonl"))) {
        return { state: "absent", lines: [], problems: [] };
    }
    const events = existsSync(join(trialDir, "events.jsonl"))
        ? readFileSync(join(trialDir, "events.jsonl"), "utf8")
        : "";
    const tools = existsSync(join(trialDir, "tools.jsonl"))
        ? readFileSync(join(trialDir, "tools.jsonl"), "utf8")
        : "";
    const verification = verificationOf(trialDir, events, tools);
    const lines = verification.credited.map((entry) =>
        operationLine(entry.record),
    );
    return {
        state: verification.state,
        lines,
        problems: verification.problems,
    };
}
