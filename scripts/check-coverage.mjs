/**
 * Coverage report generation.
 *
 * The gate owns the coverage floors: `.defined.json` declares the aggregate and
 * per-file minimums, and `defined comply` reads the lcov this command writes.
 * This script therefore generates the report and checks the one thing the gate
 * cannot see from lcov alone: every TypeScript source file was imported by the
 * suite. A file that no test imports has no lcov record and would otherwise be
 * silently absent from the measurement.
 */
import { spawnSync } from "node:child_process";
import {
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
} from "node:fs";
import { join, relative, sep } from "node:path";

const ROOT = process.cwd();
const LCOV = join(ROOT, "coverage", "lcov.info");

/**
 * Compare two strings by UTF-16 code unit, independent of the host locale.
 * @param {string} left Left-hand string.
 * @param {string} right Right-hand string.
 * @returns {number} Negative, zero, or positive.
 */
function compareCodeUnits(left, right) {
    if (left < right) return -1;
    if (left > right) return 1;
    return 0;
}

/** Run the suite with coverage over the whole source tree. */
function runCoverage() {
    rmSync(join(ROOT, "coverage"), { recursive: true, force: true });
    mkdirSync(join(ROOT, "coverage"), { recursive: true });
    const result = spawnSync(
        process.execPath,
        [
            "--test",
            "--experimental-test-coverage",
            "--test-coverage-include=src/**/*.ts",
            "--test-coverage-exclude=**/*.test.ts",
            "--test-reporter=lcov",
            `--test-reporter-destination=${LCOV}`,
            ...(process.env.OTC_COVERAGE_VERBOSE === "1"
                ? ["--test-reporter=spec", "--test-reporter-destination=stdout"]
                : []),
            "tests/**/*.test.ts",
            "src/adapters/*.test.ts",
        ],
        {
            cwd: ROOT,
            encoding: "utf8",
            stdio: "inherit",
            // Node 26.15 V8 coverage is imprecise for code loaded from the
            // gate's NODE_COMPILE_CACHE (lacks nodejs/node#67120); disable it
            // for the coverage process only.
            env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: "1" },
        },
    );
    if (result.status !== 0) {
        try {
            const log = readFileSync(
                join(ROOT, "coverage", "tests.log"),
                "utf8",
            );
            console.error(log.split("\n").slice(-120).join("\n"));
        } catch {
            console.error("coverage: no test log was written");
        }
        throw new Error(`coverage tests failed with ${String(result.status)}`);
    }
}

/** Every TypeScript source file, including files no test ever imports. */
function sourceFiles() {
    const root = join(ROOT, "src");
    const found = [];
    const walk = (directory) => {
        for (const entry of readdirSync(directory).sort(compareCodeUnits)) {
            const path = join(directory, entry);
            if (statSync(path).isDirectory()) walk(path);
            else if (
                entry.endsWith(".ts") &&
                !entry.endsWith(".test.ts") &&
                !entry.endsWith(".spec.ts")
            ) {
                found.push(relative(root, path).split(sep).join("/"));
            }
        }
    };
    walk(root);
    return found.sort(compareCodeUnits);
}

/**
 * Source files deliberately outside the measured population, with the reason.
 * Type-only modules and re-export facades are erased or measured through the
 * modules they name; every other source file must be imported by the suite.
 */
const SOURCE_EXCLUSIONS = new Map([
    ["index.ts", "public re-export facade; each module is measured directly"],
    ["contracts/types.ts", "type-only module, erased at runtime"],
    [
        "evaluators/docs/index.ts",
        "re-export facade measured through its named modules",
    ],
]);

runCoverage();
const measuredFiles = new Set(
    [...readFileSync(LCOV, "utf8").matchAll(/^SF:(.+)$/gm)].map((match) =>
        relative(join(ROOT, "src"), match[1]).split(sep).join("/"),
    ),
);
const unmeasured = sourceFiles()
    .filter((file) => !SOURCE_EXCLUSIONS.has(file))
    .filter((file) => !measuredFiles.has(file));
if (unmeasured.length > 0) {
    console.error(
        `coverage: source files were never imported by the suite: ${unmeasured.join(", ")}`,
    );
    console.error(
        "coverage: add a test that imports them, or document a legitimate exclusion",
    );
    process.exit(1);
}
