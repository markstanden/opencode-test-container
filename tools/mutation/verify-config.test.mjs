// Why use test-discovery-parity here: the mutation audit tooling tests are a
// deliberately separate tool suite, run by the declared mutation-config check;
// the product suite never loads them.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    copyFileSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const MODULE_DIR = import.meta.dirname;
const DIGEST = "a".repeat(64);
const VALID_IMAGE = `ghcr.io/markstanden/mutation-harness-node:0a46267771cc@sha256:${DIGEST}`;
const COVERAGE_COMMAND = "npm run build && node scripts/check-coverage.mjs";
const STRIKER_COMMAND =
    "tools/mutation/node_modules/.bin/stryker run tools/mutation/stryker.config.mjs";
const REQUIRED_MUTATE = [
    "src/**/*.ts",
    "!src/contracts/types.ts",
    "!src/index.ts",
    "!src/evaluators/docs/index.ts",
];

function baseHarness() {
    return {
        schemaVersion: 1,
        image: VALID_IMAGE,
        coverage: { command: COVERAGE_COMMAND },
        stryker: {
            cwd: ".",
            command: STRIKER_COMMAND,
            report: ".mutation-testing/stryker.json",
        },
    };
}

function baseScope() {
    return { mutate: [...REQUIRED_MUTATE], excludedTests: {} };
}

function baseDefined() {
    return { coverage: { node: { command: COVERAGE_COMMAND } } };
}

// Why use real-filesystem here: verify-config reads repository files, so each
// test writes an isolated temporary checkout cleaned by its t.after hook.
function writeFixture({
    harness = baseHarness(),
    scope = baseScope(),
    defined = baseDefined(),
    strykerConfigTransform = (source) => source,
} = {}) {
    const root = mkdtempSync(join(tmpdir(), "mutation-config-"));
    const mutationDir = join(root, "tools", "mutation");
    mkdirSync(mutationDir, { recursive: true });
    for (const name of [
        "verify-config.mjs",
        "stryker-config.mjs",
        "stryker.config.mjs",
    ]) {
        const source = join(MODULE_DIR, name);
        if (name === "stryker-config.mjs") {
            writeFileSync(
                join(mutationDir, name),
                strykerConfigTransform(readFileSync(source, "utf8")),
            );
        } else if (existsSync(source)) {
            copyFileSync(source, join(mutationDir, name));
        }
    }
    writeFileSync(join(mutationDir, "scope.json"), JSON.stringify(scope));
    writeFileSync(
        join(mutationDir, "mutation-harness.config.json"),
        JSON.stringify(harness),
    );
    writeFileSync(join(root, ".defined.json"), JSON.stringify(defined));
    mkdirSync(join(root, "tests", "unit"), { recursive: true });
    writeFileSync(join(root, "tests", "unit", "present.test.ts"), "");
    return root;
}

function runCheck(root) {
    // Why use process-spawn here: verify-config is a CLI entry point; the test
    // proves its exit code and diagnostic from a non-git checkout.
    return spawnSync(process.execPath, ["tools/mutation/verify-config.mjs"], {
        cwd: root,
        encoding: "utf8",
    });
}

const CASES = [
    {
        behaviour: "accepts a valid non-git checkout",
        mutate: () => ({}),
        expected: {
            status: 0,
            stream: "stdout",
            fragment: "mutation harness config ok",
        },
    },
    {
        behaviour: "rejects an unsupported schema version",
        mutate: () => ({
            harness: { ...baseHarness(), schemaVersion: 2 },
        }),
        expected: { status: 1, stream: "stderr", fragment: "schemaVersion=2" },
    },
    {
        behaviour: "rejects a mutable latest image tag",
        mutate: () => ({
            harness: {
                ...baseHarness(),
                image: `ghcr.io/markstanden/mutation-harness-node:latest@sha256:${DIGEST}`,
            },
        }),
        expected: {
            status: 1,
            stream: "stderr",
            fragment: "mutable latest tag",
        },
    },
    {
        behaviour: "rejects an image without a digest pin",
        mutate: () => ({
            harness: {
                ...baseHarness(),
                image: "ghcr.io/markstanden/mutation-harness-node:0a46267771cc",
            },
        }),
        expected: {
            status: 1,
            stream: "stderr",
            fragment: "must be digest-pinned",
        },
    },
    {
        behaviour: "rejects a short digest pin",
        mutate: () => ({
            harness: {
                ...baseHarness(),
                image: `ghcr.io/markstanden/mutation-harness-node:0a46267771cc@sha256:${"a".repeat(63)}`,
            },
        }),
        expected: {
            status: 1,
            stream: "stderr",
            fragment: "must be digest-pinned",
        },
    },
    {
        behaviour: "rejects a non-hex digest pin",
        mutate: () => ({
            harness: {
                ...baseHarness(),
                image: `ghcr.io/markstanden/mutation-harness-node:0a46267771cc@sha256:${"g".repeat(64)}`,
            },
        }),
        expected: {
            status: 1,
            stream: "stderr",
            fragment: "must be digest-pinned",
        },
    },
    {
        behaviour: "rejects an omitted image pin",
        mutate: () => {
            const harness = baseHarness();
            delete harness.image;
            return { harness };
        },
        expected: {
            status: 1,
            stream: "stderr",
            fragment: "must be digest-pinned",
        },
    },
    {
        behaviour: "rejects a wrong StrykerJS test runner",
        mutate: () => ({
            strykerConfigTransform: (source) =>
                source.replace('testRunner: "tap"', 'testRunner: "vitest"'),
        }),
        expected: {
            status: 1,
            stream: "stderr",
            fragment: "testRunner=vitest",
        },
    },
    {
        behaviour: "rejects a wrong StrykerJS working directory",
        mutate: () => {
            const harness = baseHarness();
            harness.stryker = { ...harness.stryker, cwd: "tools/mutation" };
            return { harness };
        },
        expected: {
            status: 1,
            stream: "stderr",
            fragment: "stryker.cwd=tools/mutation",
        },
    },
    {
        behaviour: "rejects a wrong StrykerJS command",
        mutate: () => {
            const harness = baseHarness();
            harness.stryker = {
                ...harness.stryker,
                command: "npx stryker run",
            };
            return { harness };
        },
        expected: {
            status: 1,
            stream: "stderr",
            fragment: "stryker.command=npx stryker run",
        },
    },
    {
        behaviour: "rejects a report path mismatch",
        mutate: () => {
            const harness = baseHarness();
            harness.stryker = {
                ...harness.stryker,
                report: ".mutation-testing/other.json",
            };
            return { harness };
        },
        expected: { status: 1, stream: "stderr", fragment: "report=" },
    },
    {
        behaviour: "rejects coverage command drift from .defined.json",
        mutate: () => ({
            defined: { coverage: { node: { command: "npm test" } } },
        }),
        expected: {
            status: 1,
            stream: "stderr",
            fragment: "coverage=",
        },
    },
    {
        behaviour: "rejects an excluded test path that does not exist",
        mutate: () => ({
            scope: {
                ...baseScope(),
                excludedTests: {
                    "tests/unit/missing.test.ts": "stale exclusion",
                },
            },
        }),
        expected: {
            status: 1,
            stream: "stderr",
            fragment: "missingExcludedTests=tests/unit/missing.test.ts",
        },
    },
    {
        behaviour: "accepts an excluded test path that exists",
        mutate: () => ({
            scope: {
                ...baseScope(),
                excludedTests: {
                    "tests/unit/present.test.ts": "existing exclusion",
                },
            },
        }),
        expected: {
            status: 0,
            stream: "stdout",
            fragment: "mutation harness config ok",
        },
    },
];

// Why not use property here: the fixed mutate-selector contract has one case
// per required pattern rather than a generated law
for (const pattern of REQUIRED_MUTATE) {
    CASES.push({
        behaviour: `rejects a missing ${pattern} mutate selector`,
        mutate: () => ({
            scope: {
                ...baseScope(),
                mutate: baseScope().mutate.filter((entry) => entry !== pattern),
            },
        }),
        expected: {
            status: 1,
            stream: "stderr",
            fragment: `missing=${pattern}`,
        },
    });
}

// Why not use property here: fixed config validation failure cases, not a law
for (const row of CASES) {
    test(`verify-config ${row.behaviour}`, (t) => {
        // Arrange
        const root = writeFixture(row.mutate());
        t.after(() => rmSync(root, { recursive: true, force: true }));

        // Act
        const result = runCheck(root);

        // Assert
        const stream =
            row.expected.stream === "stdout" ? result.stdout : result.stderr;
        assert.deepEqual(
            {
                status: result.status,
                matched: stream.includes(row.expected.fragment),
            },
            { status: row.expected.status, matched: true },
        );
    });
}
