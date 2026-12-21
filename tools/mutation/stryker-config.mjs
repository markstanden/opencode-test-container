// tools/mutation/stryker-config.mjs — pure StrykerJS config values and helpers
// shared by the Stryker config and the gate-run config check. Import-safe in a
// checkout without `.git`: no git command runs at module load.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const DEFAULT_CONCURRENCY = 4;

export const scope = JSON.parse(
    readFileSync(resolve(import.meta.dirname, "scope.json"), "utf8"),
);

export const baseConfig = {
    testRunner: "tap",
    mutate: scope.mutate,
    coverageAnalysis: "perTest",
    reporters: ["clear-text", "json"],
    timeoutMS: 10000,
    timeoutFactor: 0.1,
    dryRunTimeoutMinutes: 10,
    thresholds: { high: 100, low: 0, break: null },
    // Resumable: a completed or interrupted run writes a partial report here;
    // the audit's --force forbids the cache for a clean sweep. A cache, not
    // mutant identity.
    incremental: true,
    incrementalFile: ".mutation-testing/incremental.json",
    jsonReporter: { fileName: ".mutation-testing/stryker.json" },
    // Stryker deletes tempDirName wholesale on success, so the sandbox is a
    // subdirectory; putting it at `.mutation-testing/` would take the reports
    // with it.
    tempDirName: ".mutation-testing/sandbox",
    ignorePatterns: [".mutation-testing"],
};

function invalidConcurrency(raw) {
    return new TypeError(
        `MUTATION_CONCURRENCY must be a positive integer; got: ${raw}`,
    );
}

function compareCodeUnits(left, right) {
    if (left < right) {
        return -1;
    }
    if (left > right) {
        return 1;
    }
    return 0;
}

/**
 * Parse MUTATION_CONCURRENCY: unset or empty uses the portable default,
 * otherwise a positive safe integer.
 *
 * @param raw Raw environment value.
 * @returns The worker count.
 */
export function parseConcurrency(raw) {
    if (raw === undefined || raw === "") {
        return DEFAULT_CONCURRENCY;
    }
    if (!/^[1-9]\d*$/u.test(raw)) {
        throw invalidConcurrency(raw);
    }
    const concurrency = Number(raw);
    if (!Number.isSafeInteger(concurrency)) {
        throw invalidConcurrency(raw);
    }
    return concurrency;
}

/**
 * Select the tap test files: non-empty trimmed paths minus named exclusions,
 * in codepoint order.
 *
 * @param options Git output and excluded test paths.
 * @param options.gitFiles Newline-separated paths from git ls-files.
 * @param options.excludedTests Repo-relative test paths to drop.
 * @returns The selected test paths in codepoint order.
 */
export function selectTestFiles({ gitFiles, excludedTests }) {
    return gitFiles
        .split("\n")
        .map((file) => file.trim())
        .filter((file) => file.length > 0 && !excludedTests.has(file))
        .sort(compareCodeUnits);
}
