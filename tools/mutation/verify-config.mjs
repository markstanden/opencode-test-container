import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { baseConfig, scope } from "./stryker-config.mjs";

const repoRoot = resolve(import.meta.dirname, "../..");
const readJson = (relativePath) =>
    JSON.parse(readFileSync(resolve(repoRoot, relativePath), "utf8"));

const harness = readJson("tools/mutation/mutation-harness.config.json");
const defined = readJson(".defined.json");

const REQUIRED_MUTATE = [
    "src/**/*.ts",
    "!src/contracts/types.ts",
    "!src/index.ts",
    "!src/evaluators/docs/index.ts",
];
const STRIKER_COMMAND =
    "tools/mutation/node_modules/.bin/stryker run tools/mutation/stryker.config.mjs";
const missing = REQUIRED_MUTATE.filter(
    (pattern) => !baseConfig.mutate.includes(pattern),
);
const digestPin = /^[^@\s]+@sha256:[0-9a-f]{64}$/u;
const problems = [];
if (baseConfig.testRunner !== "tap") {
    problems.push(`testRunner=${baseConfig.testRunner}`);
}
if (missing.length > 0) {
    problems.push(`missing=${missing.join(", ")}`);
}
if (harness.schemaVersion !== 1) {
    problems.push(`schemaVersion=${harness.schemaVersion}`);
}
if (typeof harness.image !== "string" || !digestPin.test(harness.image)) {
    problems.push(`image=${harness.image} (must be digest-pinned)`);
} else if (
    harness.image.slice(0, harness.image.indexOf("@")).endsWith(":latest")
) {
    problems.push(`image=${harness.image} (mutable latest tag)`);
}
if (harness.stryker?.cwd !== ".") {
    problems.push(`stryker.cwd=${harness.stryker?.cwd}`);
}
if (harness.stryker?.command !== STRIKER_COMMAND) {
    problems.push(`stryker.command=${harness.stryker?.command}`);
}
if (harness.stryker?.report !== baseConfig.jsonReporter?.fileName) {
    problems.push(
        `report=${harness.stryker?.report} config=${baseConfig.jsonReporter?.fileName}`,
    );
}
if (harness.coverage?.command !== defined.coverage?.node?.command) {
    problems.push(
        `coverage=${harness.coverage?.command} defined=${defined.coverage?.node?.command}`,
    );
}
const missingExcludedTests = Object.keys(scope.excludedTests).filter(
    (path) => !existsSync(resolve(repoRoot, path)),
);
if (missingExcludedTests.length > 0) {
    problems.push(`missingExcludedTests=${missingExcludedTests.join(",")}`);
}
if (problems.length > 0) {
    console.error(`mutation harness config invalid: ${problems.join("; ")}`);
    process.exit(1);
}
console.log("mutation harness config ok");
