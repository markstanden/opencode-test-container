/**
 * Pure skill-trigger assessment calculations.
 *
 * Reading capture and usage evidence stays in `assess.ts`; this module folds
 * skill calls into counts, observations and criterion outcomes.
 */
import type { SkillCall } from "../../adapters/opencode/events.ts";
import type {
    SkillAssessment,
    SkillCounts,
    SkillObservation,
    SkillOutcome,
} from "./assess.ts";

/** The zeroed count block. */
export function emptyCounts(): SkillCounts {
    return {
        requestedTarget: 0,
        successfulTarget: 0,
        failedTarget: 0,
        otherSkill: 0,
        totalSkillCalls: 0,
    };
}

/** Split skill calls into target and other counts. */
export function countsOf(
    calls: readonly SkillCall[],
    targetSkillId: string,
): SkillCounts {
    const counts = emptyCounts();
    for (const call of calls) {
        counts.totalSkillCalls += 1;
        if (call.requestedId !== targetSkillId) {
            if (call.loaded) counts.otherSkill += 1;
            continue;
        }
        counts.requestedTarget += 1;
        if (call.loaded) counts.successfulTarget += 1;
        else counts.failedTarget += 1;
    }
    return counts;
}

/** An unrun assessment with no usable evidence. */
export function unrunAssessment(
    base: Omit<
        SkillAssessment,
        | "validity"
        | "observed"
        | "outcome"
        | "counts"
        | "bodyRoutes"
        | "contaminated"
        | "reasons"
        | "usage"
        | "answered"
        | "assessedAt"
    >,
    reason: string,
    assessedAt: string,
): SkillAssessment {
    return {
        ...base,
        validity: "unrun",
        observed: "unrun",
        outcome: "unknown",
        counts: emptyCounts(),
        bodyRoutes: [],
        contaminated: false,
        reasons: [reason],
        usage: null,
        answered: false,
        assessedAt,
    };
}

/** Reasons an unsafe evaluated workspace makes integrity unknown. */
export function unsafeWorkspaceReasons(evidence: {
    workspacePresent: boolean;
    workspaceSafe: boolean;
}): string[] {
    return evidence.workspacePresent && !evidence.workspaceSafe
        ? [
              "the evaluated workspace contains an unsafe object; integrity is unknown",
          ]
        : [];
}

/** The observed state independent of expectation. */
export function observationOf(counts: SkillCounts): SkillObservation {
    if (counts.successfulTarget > 0) return "target-activation";
    if (counts.otherSkill > 0) return "other-skill-only";
    return "no-invocation";
}

/** The criterion outcome for a valid observation. */
export function outcomeOf(
    expected: "activation" | "no-activation",
    counts: SkillCounts,
): SkillOutcome {
    const activated = counts.successfulTarget > 0;
    return (expected === "activation") === activated ? "pass" : "fail";
}
