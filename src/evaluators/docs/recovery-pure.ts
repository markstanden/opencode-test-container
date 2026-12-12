import { createHash } from "node:crypto";

/** The policy schema version this module understands. */
export const RECOVERY_POLICY_VERSION = 1;

/** The single failure class the initial policy may make eligible. */
export const INITIAL_ELIGIBLE_CLASS = "json-syntax";

/** The one failure class an attempt can be recovered from under this policy. */
export type EligibleFailureClass = typeof INITIAL_ELIGIBLE_CLASS;

/** A registered recovery policy, frozen with the campaign manifest. */
export interface RecoveryPolicy {
    /** The schema version; only 1 is accepted. */
    version: number;
    /** The failure classes eligible for recovery; `["json-syntax"]` only. */
    eligibleFailureClasses: EligibleFailureClass[];
    /** Completion evidence is mandatory; this policy cannot waive it. */
    requiresCompletionEvidence: true;
    /** Recoveries per failed slot; exactly one under this policy. */
    maxRecoveriesPerSlot: number;
    /** Campaign-wide recovery attempts. */
    recoveryCeiling: number;
    /** Total judge attempts, initial assessments plus recoveries. */
    totalJudgeAttempts: number;
    /** Requests per attempt the adapter exposes, or null when unavailable. */
    providerRequestLimit: number | null;
}

/** The outcome of reading one registered policy. */
export type PolicyParse =
    { ok: true; policy: RecoveryPolicy } | { ok: false; problems: string[] };

/** Whether a value is a plain JSON object. */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A non-negative integer, or null. */
function countOf(value: unknown): number | null {
    return typeof value === "number" && Number.isInteger(value) && value >= 0
        ? value
        : null;
}

/**
 * Read and validate one registered recovery policy.
 *
 * The initial policy is deliberately narrow: completion evidence is mandatory,
 * at most one recovery per slot is permitted, and the only eligible failure
 * class is a JSON syntax failure. A declaration that widens any of those is
 * refused rather than silently honoured, so a registration cannot become a
 * general retry authorisation.
 * @param value The manifest's `assessment.recovery` declaration.
 * @returns The normalised policy, or every problem found.
 */
export function parseRecoveryPolicy(value: unknown): PolicyParse {
    if (!isRecord(value)) {
        return { ok: false, problems: ["recovery policy must be an object"] };
    }
    const problems = [
        ...versionProblems(value),
        ...classProblems(value),
        ...evidenceProblems(value),
        ...budgetProblems(value),
        ...limitProblems(value),
    ];
    if (problems.length > 0) return { ok: false, problems };
    return { ok: true, policy: normalisedPolicy(value) };
}

/** Problems with the declared schema version. */
function versionProblems(value: Record<string, unknown>): string[] {
    return value.version === RECOVERY_POLICY_VERSION
        ? []
        : [`recovery policy version must be ${RECOVERY_POLICY_VERSION}`];
}

/** Problems with the eligible failure classes. */
function classProblems(value: Record<string, unknown>): string[] {
    const classes = value.eligibleFailureClasses;
    if (!Array.isArray(classes) || classes.length === 0) {
        return [
            `eligibleFailureClasses must be a nonempty array containing only ${JSON.stringify(INITIAL_ELIGIBLE_CLASS)}`,
        ];
    }
    return classes.some((entry) => entry !== INITIAL_ELIGIBLE_CLASS)
        ? [
              `eligibleFailureClasses may contain only ${JSON.stringify(INITIAL_ELIGIBLE_CLASS)} under policy version ${RECOVERY_POLICY_VERSION}`,
          ]
        : [];
}

/** Problems with the mandatory completion evidence and per-slot bound. */
function evidenceProblems(value: Record<string, unknown>): string[] {
    const problems: string[] = [];
    if (value.requiresCompletionEvidence !== true) {
        problems.push(
            "requiresCompletionEvidence must be true; the initial policy cannot waive it",
        );
    }
    if (value.maxRecoveriesPerSlot !== 1) {
        problems.push("maxRecoveriesPerSlot must be 1 under this policy");
    }
    return problems;
}

/** Problems with the two campaign-wide ceilings. */
function budgetProblems(value: Record<string, unknown>): string[] {
    const problems: string[] = [];
    const recovery = countOf(value.recoveryCeiling);
    if (recovery === null || recovery < 1) {
        problems.push("recoveryCeiling must be a positive integer");
    }
    const total = countOf(value.totalJudgeAttempts);
    if (total === null || total < 1) {
        problems.push("totalJudgeAttempts must be a positive integer");
    } else if (recovery !== null && total < recovery) {
        problems.push(
            "totalJudgeAttempts must be at least the recovery ceiling",
        );
    }
    return problems;
}

/** Problems with the declared provider-request capability. */
function limitProblems(value: Record<string, unknown>): string[] {
    const limit = value.providerRequestLimit;
    if (limit === undefined) {
        return [
            "providerRequestLimit must be declared: null when the adapter exposes no request count",
        ];
    }
    if (limit === null) return [];
    const count = countOf(limit);
    return count === null || count < 1
        ? [
              "providerRequestLimit must be null (not exposed) or a positive integer",
          ]
        : [];
}

/** The validated policy, normalised to its fixed shape. */
function normalisedPolicy(value: Record<string, unknown>): RecoveryPolicy {
    const limit = value.providerRequestLimit;
    return {
        version: RECOVERY_POLICY_VERSION,
        eligibleFailureClasses: [INITIAL_ELIGIBLE_CLASS],
        requiresCompletionEvidence: true,
        maxRecoveriesPerSlot: 1,
        recoveryCeiling: countOf(value.recoveryCeiling) as number,
        totalJudgeAttempts: countOf(value.totalJudgeAttempts) as number,
        providerRequestLimit:
            limit === null || limit === undefined ? null : (limit as number),
    };
}

/**
 * The canonical hash of a registered policy.
 * @param policy The normalised policy.
 * @returns The SHA-256 of its canonical JSON.
 */
export function recoveryPolicySha256(policy: RecoveryPolicy): string {
    return createHash("sha256")
        .update(JSON.stringify(policy), "utf8")
        .digest("hex");
}
