import {
    parseRecoveryPolicy,
    type RecoveryPolicy,
} from "../evaluators/docs/recovery-pure.ts";
import type { SelectionRecord } from "../evaluators/docs/recovery.ts";
import type { DocsTaskCase, Slot } from "../contracts/types.ts";
import type { PreparedCase, PreparedManifest } from "./prepare.ts";
import type { JudgeStateCode } from "./eligibility.ts";
import type { JudgeTally, RecordedAttempt } from "./judge.ts";

/** The registered recovery policy, or a parse refusal. */
export function policyOf(
    manifest: PreparedManifest,
):
    | { ok: true; policy: RecoveryPolicy | null }
    | { ok: false; problems: string[] } {
    const declared = manifest.campaign.assessment.recovery;
    if (declared === undefined) return { ok: true, policy: null };
    const parsed = parseRecoveryPolicy(declared);
    return parsed.ok
        ? { ok: true, policy: parsed.policy }
        : { ok: false, problems: parsed.problems };
}

/** The judge budget ceiling that also respects the campaign's declared spend. */
export function judgeCeiling(
    manifest: PreparedManifest,
    policy: RecoveryPolicy | null,
): number {
    const campaign = manifest.campaign.budgets.judgeAttempts;
    return policy === null
        ? campaign
        : Math.min(campaign, policy.totalJudgeAttempts);
}

/** Resolve one slot's case, prepared payload and judge model. */
export function resolveCase(
    manifest: PreparedManifest,
    slot: Slot,
):
    | { testCase: DocsTaskCase; prepared: PreparedCase; judgeModel: string }
    | { problem: string } {
    const testCase = manifest.suite.cases.find(
        (entry) => entry.caseId === slot.caseId,
    );
    const prepared = manifest.cases.find(
        (entry) => entry.caseId === slot.caseId,
    );
    if (testCase === undefined || prepared === undefined) {
        return { problem: `slot ${slot.slotId} has no staged case` };
    }
    if (testCase.kind !== "docs-task") {
        return {
            problem: `slot ${slot.slotId} is ${testCase.kind}; only docs-task cases are judged`,
        };
    }
    const judge = manifest.campaign.assessment.judge;
    return judge === undefined
        ? { problem: "campaign declares no judge model" }
        : { testCase, prepared, judgeModel: judge.model };
}

/** The selected attempt, or the reason it is absent. */
export function selectedAttempt(
    attempts: RecordedAttempt[],
    selection: SelectionRecord,
): { problems: string[]; selected: RecordedAttempt | null } {
    const selected = attempts.find(
        (entry) => entry.attemptId === selection.selectedAttemptId,
    );
    return selected === undefined
        ? {
              problems: [
                  `selection names an absent attempt ${String(selection.selectedAttemptId)}`,
              ],
              selected: null,
          }
        : { problems: [], selected };
}

/** The terminal refusal for a slot whose attempts are all unusable. */
export function lastFailure(
    slot: Slot,
    attempts: RecordedAttempt[],
): {
    status: "refused";
    problems: string[];
} {
    const last = attempts.at(-1) as RecordedAttempt;
    return {
        status: "refused",
        problems: [
            `slot ${slot.slotId} judge attempt ${last.attemptId} was ${last.meta.judgementStatus}` +
                (last.meta.failureClass === null
                    ? ""
                    : ` (${last.meta.failureClass})`),
        ],
    };
}

/** Fold one slot result into a fresh tally. */
export function tallyResult(
    tally: JudgeTally,
    slotId: string,
    result: {
        status: "judged" | "skipped" | "refused";
        problems: string[];
    },
): JudgeTally {
    return {
        judged:
            result.status === "judged"
                ? [...tally.judged, slotId]
                : tally.judged,
        skipped:
            result.status === "skipped"
                ? [...tally.skipped, slotId]
                : tally.skipped,
        refused:
            result.status === "judged" || result.status === "skipped"
                ? tally.refused
                : [...tally.refused, slotId],
        problems: [...tally.problems, ...result.problems],
    };
}

/** Resolve the selected slots, refusing an unknown selector. */
export function judgeSlots(
    manifest: PreparedManifest,
    slotIds: readonly string[] | undefined,
): Slot[] {
    if (slotIds === undefined) return manifest.campaign.schedule.slots;
    return slotIds.map((slotId) => {
        const found = manifest.campaign.schedule.slots.find(
            (entry) => entry.slotId === slotId,
        );
        if (found === undefined) throw new Error(`unknown slotId ${slotId}`);
        return found;
    });
}

/** Eligibility states that must stop the whole judge invocation before spend. */
const BLOCKING_STATES: ReadonlySet<JudgeStateCode> = new Set([
    "not-declared",
    "not-docs",
    "assessment-missing",
    "assessment-untrustworthy",
    "assessment-invalid",
    "assessment-unknown",
    "selection-conflict",
    "unsettled",
]);

/** Whether a decision blocks any paid dispatch in this invocation. */
export function blocksSpend(code: JudgeStateCode): boolean {
    return BLOCKING_STATES.has(code);
}

/** Resolve the docs case and judge model for one sandbox plan. */
export function resolveSandboxCase(
    manifest: PreparedManifest,
    slotId: string,
):
    | { ok: true; slot: Slot; testCase: DocsTaskCase; judgeModel: string }
    | { ok: false; problems: string[] } {
    const slot = manifest.campaign.schedule.slots.find(
        (entry) => entry.slotId === slotId,
    );
    const testCase = manifest.suite.cases.find(
        (entry) => entry.caseId === slot?.caseId,
    );
    if (slot === undefined || testCase?.kind !== "docs-task") {
        return { ok: false, problems: [`slot ${slotId} has no docs case`] };
    }
    const judgeModel = manifest.campaign.assessment.judge?.model;
    return judgeModel === undefined
        ? {
              ok: false,
              problems: ["the campaign declares no judge model"],
          }
        : { ok: true, slot, testCase, judgeModel };
}
