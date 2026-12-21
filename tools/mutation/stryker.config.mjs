// tools/mutation/stryker.config.mjs — the OTC audit's Stryker config.
//
// Consumer-owned: binds this checkout's scope, test selection, pins and
// artefact paths for the shared mutation-harness engine. `tools/mutation/` is
// an isolated tool package: it is not product code, not gate config and not
// part of the root package's dependency graph.
//
// The audit is on demand and audit-only: `.defined.json` carries no mutation
// entry and no mutation suite runs in the gate. Scope and exclusions live in
// `scope.json`; pure values and helpers live in `stryker-config.mjs`.

import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

import {
    baseConfig,
    parseConcurrency,
    scope,
    selectTestFiles,
} from "./stryker-config.mjs";

const repoRoot = resolve(import.meta.dirname, "../..");
const gitFiles = execFileSync(
    "/usr/bin/git",
    ["ls-files", "-co", "--exclude-standard", "tests/**/*.test.ts"],
    { cwd: repoRoot, encoding: "utf8" },
);
const testFiles = selectTestFiles({
    gitFiles,
    excludedTests: new Set(Object.keys(scope.excludedTests)),
});

export default {
    ...baseConfig,
    tap: { testFiles },
    concurrency: parseConcurrency(process.env.MUTATION_CONCURRENCY),
};
