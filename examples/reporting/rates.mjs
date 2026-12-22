#!/usr/bin/env node
/**
 * Per-case, per-arm rates from an OTC `report.json`.
 *
 * OTC scores slots and never collapses them into a rate. Two different rates
 * matter, and they answer different questions:
 *
 * - activation rate: valid slots that observed target activation / valid slots.
 *   A positive case usually wants this high; a negative wants it low.
 * - criterion pass rate: valid slots scored pass / valid slots. High is good for
 *   both expectations, because a correct negative is a pass without activation.
 *
 * Only valid slots enter either denominator; invalid, unknown and unrun slots
 * are reported separately. With no valid slots the rate is unavailable, not
 * zero.
 *
 * Sharded campaigns publish one report per root. Pass every report to merge
 * them before rates: a duplicate slot id is refused, and every scheduled slot
 * absent from a shard must still appear as its own unrun row, so the merged
 * denominator is the frozen schedule rather than whatever arrived.
 *
 * Usage: node rates.mjs <report.json> [<report.json>…] [--control <caseId>]…
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** A valid-vs-observed count pair; `rate` is null when nothing was valid. */
// Why use adapter-surface here: pure rate calculation and renderer live beside the CLI entry point that prints them.
function ratio(count, denominator) {
    return {
        count,
        denominator,
        rate: denominator === 0 ? null : count / denominator,
    };
}

/** The empty accumulator for one case and arm. */
// Why use adapter-surface here: pure rate calculation and renderer live beside the CLI entry point that prints them.
function emptyRow(caseId, armId, expected, control) {
    return {
        caseId,
        armId,
        expected,
        control,
        scheduled: 0,
        valid: 0,
        activation: 0,
        pass: 0,
        excluded: { invalid: 0, unknown: 0, unrun: 0 },
    };
}

/** Add one slot to its case-and-arm row. */
// Why use adapter-surface here: pure rate calculation and renderer live beside the CLI entry point that prints them.
function accumulate(row, slot) {
    row.scheduled += 1;
    if (slot.validity === "valid") {
        row.valid += 1;
        if (slot.observed === "target-activation") row.activation += 1;
        if (slot.outcome === "pass") row.pass += 1;
        return;
    }
    if (slot.validity === "invalid") {
        row.excluded.invalid += 1;
        return;
    }
    if (slot.validity === "unknown") {
        row.excluded.unknown += 1;
        return;
    }
    row.excluded.unrun += 1;
}

// Why use adapter-surface here: pure rate calculation and renderer live beside the CLI entry point that prints them.
/**
 * Summarise a report into one row per case and arm. Settings may name
 * explicit-invocation control case ids.
 * @param report The `report.json` document.
 * @param [options] Optional settings.
 * @returns Treatment rows and control rows, each with both rates.
 */
export function summariseRates(report, options = {}) {
    const controls = new Set(options.controls ?? []);
    const rows = new Map();
    for (const slot of report?.slots ?? []) {
        const caseId = String(slot.caseId);
        const armId = String(slot.armId);
        const key = `${caseId}\u0000${armId}`;
        let row = rows.get(key);
        if (row === undefined) {
            row = emptyRow(
                caseId,
                armId,
                String(slot.expected ?? ""),
                controls.has(caseId),
            );
            rows.set(key, row);
        }
        accumulate(row, slot);
    }
    const described = [...rows.values()]
        .map((row) => ({
            caseId: row.caseId,
            armId: row.armId,
            expected: row.expected,
            control: row.control,
            scheduled: row.scheduled,
            valid: row.valid,
            activation: ratio(row.activation, row.valid),
            pass: ratio(row.pass, row.valid),
            excluded: row.excluded,
        }))
        .sort((left, right) =>
            left.caseId === right.caseId
                ? left.armId.localeCompare(right.armId)
                : left.caseId.localeCompare(right.caseId),
        );
    return {
        rows: described.filter((row) => !row.control),
        controls: described.filter((row) => row.control),
    };
}

// Why use adapter-surface here: pure rate calculation and renderer live beside the CLI entry point that prints them.
/**
 * Merge reports from separate campaign roots into one checked document.
 *
 * Every root is prepared from the same campaign, so every report lists the
 * whole frozen schedule: slots a shard did not run appear as `unrun` rows.
 * The merge therefore reconciles by slot id rather than concatenating:
 *
 * - a slot executed in exactly one shard takes that shard's row;
 * - a slot unrun in every shard is preserved once as an unrun row;
 * - a slot executed in more than one shard is a contradiction and is refused,
 *   because two roots disagree about the same frozen slot.
 *
 * Reports must name the same campaign and suite.
 * @param reports One or more parsed `report.json` documents.
 * @returns The merged report with one row per scheduled slot.
 */
export function mergeReports(reports) {
    if (reports.length === 0) throw new Error("no reports to merge");
    if (reports.length === 1) return reports[0];
    const identity = reports.map(
        (report) =>
            `${String(report?.campaignId)}\u0000${String(report?.suiteId)}`,
    );
    if (new Set(identity).size !== 1) {
        throw new Error(
            `reports name different campaigns: ${[...new Set(identity)].join(", ")}`,
        );
    }
    const merged = new Map();
    for (const report of reports) {
        for (const slot of report?.slots ?? []) {
            reconcile(merged, slot);
        }
    }
    return {
        ...reports[0],
        slots: [...merged.values()].map((entry) => entry.row),
    };
}

// Why use adapter-surface here: pure rate calculation and renderer live beside the CLI entry point that prints them.
/**
 * Fold one report row into the merged slot map.
 * @param merged Slot id to its chosen row and execution state.
 * @param slot One report slot row.
 */
function reconcile(merged, slot) {
    const slotId = String(slot.slotId);
    const executed = String(slot.validity) !== "unrun";
    const existing = merged.get(slotId);
    if (existing === undefined) {
        merged.set(slotId, { row: slot, executed });
        return;
    }
    if (existing.executed && executed) {
        throw new Error(
            `slot ${slotId} was executed in more than one shard (${String(existing.row.validity)} and ${String(slot.validity)}); shards must be disjoint`,
        );
    }
    if (executed) merged.set(slotId, { row: slot, executed });
}

/** One rate as `count/denominator` or `unavailable`. */
// Why use adapter-surface here: pure rate calculation and renderer live beside the CLI entry point that prints them.
function cell(count, denominator) {
    return denominator === 0 ? "unavailable" : `${count}/${denominator}`;
}

/** The Markdown table for one group of rows. */
// Why use adapter-surface here: pure rate calculation and renderer live beside the CLI entry point that prints them.
function table(rows) {
    const lines = [
        "| Case | Arm | Expected | Valid | Activation | Pass | Invalid | Unknown | Unrun |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ];
    for (const row of rows) {
        lines.push(
            `| ${row.caseId} | ${row.armId} | ${row.expected} | ${row.valid}/${row.scheduled} | ${cell(
                row.activation.count,
                row.activation.denominator,
            )} | ${cell(row.pass.count, row.pass.denominator)} | ${row.excluded.invalid} | ${row.excluded.unknown} | ${row.excluded.unrun} |`,
        );
    }
    return lines.join("\n");
}

// Why use adapter-surface here: pure rate calculation and renderer live beside the CLI entry point that prints them.
/**
 * Render a summary as Markdown, with controls kept in their own section.
 * @param summary The value returned by {@link summariseRates}.
 * @returns A Markdown document.
 */
export function renderRates(summary) {
    if (summary.rows.length === 0 && summary.controls.length === 0) {
        return "No slots in this report.";
    }
    const sections = [
        "Activation is target activation over valid slots; pass is the criterion outcome over valid slots. A correct negative passes without activating.",
    ];
    if (summary.rows.length > 0) sections.push(table(summary.rows));
    if (summary.controls.length > 0) {
        sections.push(
            "## Controls (explicit invocation; not a trigger rate)",
            table(summary.controls),
        );
    }
    return sections.join("\n\n");
}

/** Read the CLI arguments: report paths and zero or more control case ids. */
// Why use adapter-surface here: pure rate calculation and renderer live beside the CLI entry point that prints them.
function options(argv) {
    const controls = [];
    const paths = [];
    for (let index = 0; index < argv.length; index += 1) {
        const argument = argv[index];
        if (argument === "--control") {
            index += 1;
            if (argv[index] !== undefined) controls.push(argv[index]);
            continue;
        }
        paths.push(argument);
    }
    return { paths, controls };
}

if (
    process.argv[1] !== undefined &&
    import.meta.url === pathToFileURL(process.argv[1]).href
) {
    const { paths, controls } = options(process.argv.slice(2));
    if (paths.length === 0) {
        console.error(
            "usage: node rates.mjs <report.json> [<report.json>…] [--control <caseId>]…",
        );
        process.exit(2);
    }
    try {
        const report = mergeReports(
            paths.map((path) => JSON.parse(readFileSync(path, "utf8"))),
        );
        console.log(renderRates(summariseRates(report, { controls })));
    } catch (error) {
        console.error(
            `rates: ${error instanceof Error ? error.message : String(error)}`,
        );
        process.exit(2);
    }
}
