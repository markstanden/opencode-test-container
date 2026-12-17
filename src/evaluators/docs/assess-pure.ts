/**
 * Pure docs-assessment calculations.
 *
 * Reading trial, workspace and journal evidence stays in `assess.ts`; this
 * module builds assessment responses and renders verified operations from the
 * facts the adapter observed.
 */
import type { SuiteCase } from "../../contracts/types.ts";
import { displayValue } from "../../contracts/display.ts";
import type { Usage } from "../../adapters/opencode/events.ts";
import type { PrimaryCheckRecord } from "../../campaign/primary.ts";
import type { HostDispatches, JournalVerification } from "./journal-pure.ts";
import type { DocsAssessment, DocsBase, DocsCounts } from "./assess.ts";

/** The one docs case shape. */
type DocsCase = Extract<SuiteCase, { kind: "docs-task" }>;

/** Build an unrun response without inventing evidence. */
export function unrunDocs(
    base: DocsBase,
    problems: string[],
    assessedAt: string,
): DocsAssessment {
    return {
        ...base,
        validity: "unrun",
        outcome: "unknown",
        counts: {
            creditedCalls: 0,
            creditedWrites: 0,
            attemptedWrites: 0,
            rejectedLines: 0,
            searchCalls: 0,
        },
        journal: {
            state: "absent",
            credited: 0,
            rejected: 0,
            problems,
        },
        target: null,
        primary: null,
        reasons: problems,
        usage: null,
        answered: false,
        assessedAt,
    };
}

/** Build an invalid response from integrity problems. */
export function invalidDocs(options: {
    base: DocsBase;
    counts: DocsCounts;
    journal: DocsAssessment["journal"];
    primary: DocsAssessment["primary"];
    reasons: string[];
    usage: Usage | null;
    answered: boolean;
    assessedAt: string;
}): DocsAssessment {
    return {
        ...options.base,
        validity: "invalid",
        outcome: "unknown",
        counts: options.counts,
        journal: options.journal,
        target: null,
        primary: options.primary,
        reasons: options.reasons,
        usage: options.usage,
        answered: options.answered,
        assessedAt: options.assessedAt,
    };
}

/** Build an unknown-validity response (separation could not establish more). */
export function unknownDocs(
    options: Parameters<typeof invalidDocs>[0],
): DocsAssessment {
    return { ...invalidDocs(options), validity: "unknown" };
}

/** Check retained and omitted text in one written file. */
export function textReasons(
    target: string,
    text: string,
    testCase: DocsCase,
): string[] {
    const retained = (testCase.expectedDocs.retains ?? []).flatMap((value) =>
        text.includes(value)
            ? []
            : [`${target} does not retain ${JSON.stringify(value)}`],
    );
    const omitted = (testCase.expectedDocs.omits ?? []).flatMap((value) =>
        text.includes(value)
            ? [`${target} contains forbidden ${JSON.stringify(value)}`]
            : [],
    );
    const link = testCase.expectedDocs.link;
    return [
        ...retained,
        ...omitted,
        ...(link !== undefined && !text.includes(`](${link})`)
            ? [`${target} does not link ${link}`]
            : []),
    ];
}

/** The readable parts of one docs operation input. */
export function operationInputParts(input: Record<string, unknown>): string[] {
    const parts: string[] = [];
    if (typeof input.search === "string")
        parts.push(`search "${input.search}"`);
    if (typeof input.read === "string") parts.push(`read ${input.read}`);
    if (typeof input.check === "string") parts.push(`check ${input.check}`);
    const add = input.add;
    if (typeof add === "object" && add !== null) {
        const declaration = add as Record<string, unknown>;
        parts.push(
            `${displayValue(declaration.mode ?? "create")} ${displayValue(declaration.path ?? "(body)")}`,
        );
    }
    return parts;
}

/** One verified docs operation, rendered for the judge. */
export function operationLine(entry: Record<string, unknown>): string {
    const surface = entry.surface === "codemode-twin" ? "twin" : "native";
    const input =
        typeof entry.input === "object" && entry.input !== null
            ? (entry.input as Record<string, unknown>)
            : {};
    const parts = operationInputParts(input);
    return `${displayValue(entry.status ?? "unknown")} ${surface} ${parts.join("; ") || "help"}`;
}

/** Whether an absent journal contradicts the case's declared operation need. */
export function journalAbsenceProblem(
    testCase: DocsCase,
    verification: JournalVerification,
    host: HostDispatches,
): string | null {
    if (verification.state !== "absent") {
        return verification.state === "verified"
            ? null
            : `docs journal is ${verification.state}; no operation is credited`;
    }
    const dispatched = host.nativeCalls.length + host.dispatches.length;
    const expectsOperations =
        (testCase.criterion?.minVerifiedCalls ?? 0) > 0 ||
        testCase.expectedDocs.kind !== "none";
    return dispatched > 0 || expectsOperations
        ? "docs journal is absent; no operation is credited"
        : null;
}

/** Journal integrity problems for a docs trial; capture is checked separately. */
export function docsIntegrity(
    testCase: DocsCase,
    verification: JournalVerification,
    host: HostDispatches,
): string[] {
    const integrity: string[] = [];
    const absence = journalAbsenceProblem(testCase, verification, host);
    if (absence !== null) integrity.push(absence);
    if (verification.rejected.length > 0) {
        integrity.push(
            `${verification.rejected.length} journal line(s) were rejected: ${verification.rejected
                .map((entry) => entry.reason)
                .join(", ")}`,
        );
    }
    return integrity;
}

/** Why a declared primary check stops assessment before the criterion. */
export function primarySeparation(
    testCase: DocsCase,
    record: PrimaryCheckRecord | null,
): { validity: "invalid" | "unknown"; reasons: string[] } | null {
    if (testCase.primaryCheck === undefined || record === null) {
        return testCase.primaryCheck === undefined
            ? null
            : {
                  validity: "invalid",
                  reasons: [
                      `primary check ${testCase.primaryCheck.id} has no recorded result`,
                  ],
              };
    }
    return record.status === "timeout" || record.status === "error"
        ? {
              validity: "unknown",
              reasons: [
                  `primary check ${record.id} ${record.status}: ${record.reason ?? record.stderr.trim()}`,
              ],
          }
        : null;
}

/** A failed primary check adds one non-compensable criterion reason. */
export function primaryFailure(record: PrimaryCheckRecord | null): string[] {
    return record !== null && record.status === "fail"
        ? [`primary check ${record.id} failed (exit ${String(record.exit)})`]
        : [];
}

/** The compact primary-check summary a docs assessment carries. */
export function primarySummary(
    record: PrimaryCheckRecord | null,
): DocsAssessment["primary"] {
    return record === null
        ? null
        : { id: record.id, status: record.status, exit: record.exit };
}
