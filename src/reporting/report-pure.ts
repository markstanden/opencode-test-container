import { sha256Of } from "../contracts/canonical.ts";
import { displayValue } from "../contracts/display.ts";
import type { StoredAssessment } from "../campaign/assess.ts";
import type { Report } from "./report.ts";

/** The slot table rows. */
function slotRows(report: Report): string[] {
    return report.slots.map((slot) => {
        const counts = Object.entries(slot.counts)
            .map(([key, value]) => `${key}=${value}`)
            .join(" ");
        const judgement =
            slot.judgement === null
                ? "unjudged"
                : `${slot.judgement.documentationOutcome} (${String(slot.judgement.utility)}); ${slot.judgement.selectedAttemptId}`;
        return `| ${slot.slotId} | ${slot.caseId} | ${slot.armId} | ${slot.repetitionId} | ${slot.expected} | ${slot.observed} | ${slot.validity} | ${slot.outcome} | ${counts} | ${judgement} |`;
    });
}

/** The refusal and unknown section, when any slot has a reason. */
function reasonSection(report: Report): string[] {
    const reasons = report.slots.filter((slot) => slot.reasons.length > 0);
    if (reasons.length === 0) return [];
    return [
        "",
        "## Refusals and unknowns",
        "",
        ...reasons.map(
            (slot) => `- **${slot.slotId}**: ${slot.reasons.join("; ")}`,
        ),
    ];
}

/** The judge integrity section, when any slot has a diagnostic. */
function judgeIntegritySection(report: Report): string[] {
    const problems = report.slots.filter(
        (slot) => slot.judgeProblems.length > 0,
    );
    if (problems.length === 0) return [];
    return [
        "",
        "## Judge integrity",
        "",
        ...problems.flatMap((slot) =>
            slot.judgeProblems.map(
                (problem) => `- **${slot.slotId}**: ${problem}`,
            ),
        ),
    ];
}

/** The per-run usage section, with any unverified record named. */
function usageSection(report: Report): string[] {
    return report.slots.flatMap((slot) => {
        const usage = slot.usage;
        const note =
            slot.usageProblems.length === 0
                ? ""
                : ` [${slot.usageProblems.join("; ")}]`;
        if (usage === null)
            return [
                `- ${slot.slotId}: unknown (no accepted usage record)${note}`,
            ];
        return [
            `- ${slot.slotId}: input ${displayValue(usage.inputTokens ?? "unknown")}, output ${displayValue(usage.outputTokens ?? "unknown")}, cache read ${displayValue(usage.cacheReadTokens ?? "unknown")}, reported ${displayValue(usage.reported ?? false)}${note}`,
        ];
    });
}

/** Render the human-readable report. */
export function markdownOf(report: Report): string {
    return [
        `# OTC report — ${report.campaignId}`,
        "",
        `- Suite: \`${report.suiteId}\``,
        `- Image: \`${report.imageId}\``,
        `- Closed: ${report.closedAt ?? "no"}`,
        `- Generated: ${report.generatedAt}`,
        `- Report identity: \`${report.reportSha256}\``,
        "",
        "## Denominator",
        "",
        `Scheduled ${report.denominators.scheduled}; assessed ${report.denominators.assessed}; valid ${report.denominators.valid}; invalid ${report.denominators.invalid}; unknown ${report.denominators.unknown}; unrun ${report.denominators.unrun}; judged ${report.denominators.judged}; unjudged ${report.denominators.unjudged}.`,
        "",
        `Pass ${report.totals.pass}; fail ${report.totals.fail}; unknown ${report.totals.unknown}. The valid denominator is pass + fail (${report.totals.pass + report.totals.fail}); invalid and unrun runs are excluded and listed below.`,
        "",
        "## Slots",
        "",
        "| Slot | Case | Arm | Rep | Expected | Observed | Validity | Outcome | Counts | Judgement |",
        "| ---- | ---- | --- | --- | -------- | -------- | -------- | ------- | ------ | --------- |",
        ...slotRows(report),
        ...reasonSection(report),
        ...judgeIntegritySection(report),
        "",
        "## Per-run usage",
        "",
        ...usageSection(report),
        "",
    ].join("\n");
}

/** The canonical identity of a report without its own identity field. */
export function reportIdentity(report: Report): string {
    const body: Record<string, unknown> = { ...report };
    delete body.reportSha256;
    return sha256Of(body);
}

/** Ensure a report's identity still matches its content. */
export function reportIntact(report: Report): boolean {
    return reportIdentity(report) === report.reportSha256;
}

/** The usage hash bound into metadata, or null. */
export function boundUsageHash(
    meta: Record<string, unknown> | null,
): string | null {
    return meta !== null && typeof meta.usageSha256 === "string"
        ? meta.usageSha256
        : null;
}

/** The expected/observed pair for either evaluator. */
export function observedOf(assessment: StoredAssessment): {
    expected: string;
    observed: string;
    counts: Record<string, number>;
} {
    if (assessment.kind === "skill-activation") {
        return {
            expected: assessment.expected,
            observed: assessment.observed,
            counts: assessment.counts as unknown as Record<string, number>,
        };
    }
    return {
        expected: assessment.expected,
        observed: assessment.outcome,
        counts: assessment.counts as unknown as Record<string, number>,
    };
}

/**
 * Render one report's Markdown from the same structured value its JSON uses.
 * @param report The derived report.
 * @returns The Markdown document.
 */
export function reportMarkdown(report: Report): string {
    return markdownOf(report);
}
