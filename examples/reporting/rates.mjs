#!/usr/bin/env node
/**
 * Per-case, per-arm rates from an OTC `report.json` (CLI wrapper).
 *
 * The calculations, merged-report reconciliation and Markdown renderer live in
 * `rates-pure.mjs`; this entry point reads the report files and prints the
 * rendered summary.
 *
 * Usage: node rates.mjs <report.json> [<report.json>…] [--control <caseId>]…
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import {
    mergeReports,
    options,
    renderRates,
    summariseRates,
} from "./rates-pure.mjs";

export { mergeReports, renderRates, summariseRates } from "./rates-pure.mjs";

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
