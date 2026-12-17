/**
 * Pure status-document calculations.
 *
 * Reading manifests, evidence, ledgers and claims stays in `status.ts`; this
 * module derives lifecycle state, judgement counts, counts and next actions
 * from the observed facts.
 */
import type { LifecycleState } from "../contracts/types.ts";
import { joinPath } from "../contracts/paths-pure.ts";
import type { StoredAssessment } from "./assess.ts";
import type { JudgeState } from "./eligibility.ts";
import type { PreparedManifest } from "./prepare.ts";
import type { NextAction, StatusReport } from "./status.ts";

/** The judgement counts accumulated across scheduled slots. */
export interface JudgementCounts {
    /** Slots with a checked judgement. */
    judged: number;
    /** Completed slots awaiting a checked judgement. */
    pending: number;
    /** Slots whose attempts ended without a usable verdict. */
    failed: number;
    /** Packet and selection integrity diagnostics. */
    problems: string[];
}

/** Derive the finite lifecycle state from checked evidence. */
export function lifecycleStateOf(options: {
    manifest: PreparedManifest;
    frozen: boolean;
    starts: number;
    closed: boolean;
    allAssessed: boolean;
    blocked: boolean;
}): LifecycleState {
    if (options.blocked) return "blocked";
    if (options.closed) return "closed";
    if (options.allAssessed) return "assessed";
    if (options.starts > 0) return "running";
    return options.frozen ? "frozen" : "prepared";
}

/** Fold one slot's state into a fresh judgement count block. */
export function countJudgement(
    counts: JudgementCounts,
    slotId: string,
    state: JudgeState,
): JudgementCounts {
    if (state.code === "judged") {
        return { ...counts, judged: counts.judged + 1 };
    }
    if (state.code === "terminal-failures") {
        return { ...counts, failed: counts.failed + 1 };
    }
    if (state.code === "pending") {
        return { ...counts, pending: counts.pending + 1 };
    }
    if (
        state.code === "selection-conflict" ||
        state.code === "selection-missing" ||
        state.code === "unsettled"
    ) {
        return {
            ...counts,
            problems: [...counts.problems, `${slotId}: ${state.reason}`],
        };
    }
    return counts;
}

/** The judge action when completed slots are awaiting a checked judgement. */
export function judgeAction(
    root: string,
    judgement: StatusReport["judgement"],
): NextAction[] {
    return judgement !== null && judgement.pending > 0
        ? [
              {
                  command: `otc judge --root ${JSON.stringify(root)}`,
                  reason: `${judgement.pending} completed slot(s) have no checked judgement`,
              },
          ]
        : [];
}

/** Build the actionable next commands from state, never from constants. */
export function nextActionsOf(options: {
    root: string;
    manifest: PreparedManifest;
    frozen: boolean;
    closed: boolean;
    starts: number;
    completed: number;
    assessments: number;
    /** Trial claims observed for this same status response. */
    used: number;
    judgement: StatusReport["judgement"];
}): NextAction[] {
    const quoted = JSON.stringify(options.root);
    if (!options.frozen) {
        return [
            {
                command: `otc freeze --root ${quoted}`,
                reason: "the prepared payload is not frozen",
            },
        ];
    }
    if (options.closed) {
        return [
            {
                command: `otc analyse --root ${quoted} --out ${JSON.stringify(joinPath(options.root, "reports", "final"))}`,
                reason: "the campaign is closed; render final analysis",
            },
        ];
    }
    const slots = options.manifest.campaign.schedule.slots;
    const remaining = options.manifest.campaign.budgets.trials - options.used;
    const unstarted = slots.length - options.starts;
    const actions: NextAction[] = [];
    if (unstarted > 0 && remaining > 0) {
        actions.push({
            command: `otc run --root ${quoted}`,
            reason: `${unstarted} slot(s) unstarted, ${remaining} trial(s) budgeted`,
        });
    } else if (unstarted === 0 && options.assessments < slots.length) {
        actions.push({
            command: `otc assess --root ${quoted}`,
            reason: "every started slot has evidence; deterministic assessment is pending",
        });
    }
    actions.push(...judgeAction(options.root, options.judgement));
    if (options.starts > 0 && options.completed === options.starts) {
        actions.push({
            command: `otc close --root ${quoted}`,
            reason: "all started trials have ended",
        });
    }
    return actions;
}

/** The empty blocked document for a root that cannot be read. */
export function blockedDocument(
    root: string,
    problems: string[],
): StatusReport {
    return {
        schemaVersion: 1,
        state: "blocked",
        campaignId: null,
        suiteId: null,
        root,
        imageId: null,
        frozenAt: null,
        closedAt: null,
        counts: {
            slots: 0,
            started: 0,
            completed: 0,
            assessed: 0,
            pass: 0,
            fail: 0,
            unknown: 0,
        },
        tool: null,
        budgets: null,
        judgement: null,
        nextActions: [],
        problems,
    };
}

/** The report's counts, derived only from checked valid assessments. */
export function countsOf(
    manifest: PreparedManifest,
    starts: number,
    completed: number,
    valid: readonly StoredAssessment[],
): StatusReport["counts"] {
    return {
        slots: manifest.campaign.schedule.slots.length,
        started: starts,
        completed,
        assessed: valid.length,
        pass: valid.filter((entry) => entry.outcome === "pass").length,
        fail: valid.filter((entry) => entry.outcome === "fail").length,
        unknown: valid.filter((entry) => entry.outcome === "unknown").length,
    };
}
