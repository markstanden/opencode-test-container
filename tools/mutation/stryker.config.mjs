import { execSync } from "node:child_process";

/**
 * Test files the tap runner must not select, keyed by the path `git ls-files`
 * returns, with the measured reason. The tap runner expands `testFiles` with
 * the `glob` package, which ignores `!` negation, so exclusions belong here
 * rather than in a glob pattern.
 *
 * @type {Record<string, string>}
 */
const EXCLUDED_TESTS = {
    "tests/unit/assessment-identity.test.ts":
        "spawns race-assess children and cleans its mkdtemp roots in after(); forceBail skips after(), so each kill leaks a temp root and can orphan a child waiting on the start file",
    "tests/unit/closure-race.test.ts":
        "spawns children behind a start-file barrier; a failing mutant or timeout kills the parent before the child is reaped, leaving a spinner",
    "tests/unit/reservations.test.ts":
        "spawns claimBudget children behind a start-file barrier; the same forceBail/timeout leak leaves spinners",
    "tests/docs-analysis/campaign-launch-boundary.test.ts":
        "spawns BARRIER workers; a failure before the barrier is released strands them",
    "tests/docs-analysis/judge-recovery-policy.test.ts":
        "spawns claimRecoveryBudget BARRIER workers; a failure before the barrier is released strands them",
    "tests/unit/coverage-campaign-signal.test.ts":
        "emits SIGINT into the test process; the tap runner's own signal hook calls process.exit(128 + signalNumber) with no number and aborts the run (RangeError: code NaN). The handler is exercised in the normal suite; excluding one test, not the 68 lifecycle tests beside it",
};

/**
 * Every tracked test file, minus the named exclusions. Computed rather than
 * hand-listed so a new test is in scope by default; the config is imported by
 * Stryker with the repository root as the working directory.
 */
const testFiles = execSync('git ls-files "tests/**/*.test.ts"', {
    encoding: "utf8",
})
    .trim()
    .split("\n")
    .filter((file) => file !== "" && !(file in EXCLUDED_TESTS))
    .sort();

export default {
    testRunner: "tap",
    tap: { testFiles },
    mutate: [
        "src/**/*.ts",
        "!src/contracts/types.ts",
        "!src/index.ts",
        "!src/evaluators/docs/index.ts",
    ],
    coverageAnalysis: "perTest",
    reporters: ["clear-text", "json"],
    // Cores minus two would be 14 on this host; 10 bounds how fast a test that
    // spawns children can accumulate orphans if the exclusion list is wrong.
    concurrency: 10,
    dryRunTimeoutMinutes: 10,
    // Estate comparability pin (2026-12-13): a timeout at high fan-out is a
    // budget expiry, not a survivor. The trial arm in stryker-trial.config.mjs
    // overrides timeoutFactor to 0 for an isolated comparison.
    timeoutMS: 10000,
    timeoutFactor: 0.1,
    thresholds: { high: 100, low: 0, break: null },
    // Resumable: a completed or interrupted run writes a partial report here;
    // --force ignores it for a clean audit. A cache, not mutant identity.
    incremental: true,
    incrementalFile: ".mutation-testing/incremental.json",
    tempDirName: ".mutation-testing/sandbox",
    jsonReporter: { fileName: ".mutation-testing/stryker.json" },
    ignorePatterns: [".mutation-testing"],
};
