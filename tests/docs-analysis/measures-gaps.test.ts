import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    operationMatchesChangedDocument,
    operationMatchesNoteLake,
    operationMatchesNotePath,
    type DocsOperation,
} from "../../src/evaluators/docs/analysis/measures.ts";

/** One docs operation with explicit identity fields. */
function operation(overrides: Partial<DocsOperation> = {}): DocsOperation {
    return {
        verb: "read",
        status: "completed",
        success: null,
        surface: "native",
        line: "",
        path: null,
        target: null,
        lake: "docs",
        ...overrides,
    };
}

const declaration = { note: "ops/deploy.md", lake: "docs", facts: [] };

describe("retrieval identity matching", () => {
    const pathCases: ReadonlyArray<{
        readonly verdict: "accepts" | "refuses";
        readonly name: string;
        readonly overrides: Partial<DocsOperation>;
        readonly expected: boolean;
        readonly note?: string;
    }> = [
        {
            verdict: "accepts",
            name: "the reported path",
            overrides: { path: "lakes/docs/ops/deploy.md" },
            expected: true,
        },
        {
            verdict: "accepts",
            name: "the qualified target path",
            overrides: { target: "docs/ops/deploy.md" },
            expected: true,
        },
        {
            verdict: "accepts",
            name: "the bare target",
            overrides: { target: "ops/deploy.md" },
            expected: true,
        },
        {
            verdict: "refuses",
            name: "a suffix",
            overrides: { path: "shared/db/pool.md" },
            expected: false,
            note: "db/pool.md",
        },
        {
            verdict: "refuses",
            name: "a contradiction between path and target",
            overrides: {
                path: "lakes/docs/ops/deploy.md",
                target: "ops/other.md",
            },
            expected: false,
        },
        {
            verdict: "refuses",
            name: "a missing identity",
            overrides: {},
            expected: false,
        },
    ];

    for (const { verdict, name, overrides, expected, note } of pathCases) {
        it(`${verdict} ${name}`, () => {
            // Arrange
            const subject = { ...declaration, note: note ?? declaration.note };

            // Act & Assert
            assert.equal(
                operationMatchesNotePath(operation(overrides), subject),
                expected,
            );
        });
    }

    const lakeCases: ReadonlyArray<{
        readonly verdict: "accepts" | "refuses";
        readonly name: string;
        readonly lake: string;
        readonly expected: boolean;
    }> = [
        {
            verdict: "accepts",
            name: "the declared lake",
            lake: "docs",
            expected: true,
        },
        {
            verdict: "refuses",
            name: "a different lake",
            lake: "shared",
            expected: false,
        },
    ];

    for (const { verdict, name, lake, expected } of lakeCases) {
        it(`${verdict} ${name}`, () => {
            // Act & Assert
            assert.equal(
                operationMatchesNoteLake(operation({ lake }), declaration),
                expected,
            );
        });
    }
});

describe("changed-document matching", () => {
    const document = {
        path: "ops/deploy.md",
        lake: "docs",
        kind: "modified",
    } as const;
    const cases: ReadonlyArray<{
        readonly verdict: "accepts" | "refuses";
        readonly name: string;
        readonly overrides: Partial<DocsOperation>;
        readonly expected: boolean;
    }> = [
        {
            verdict: "accepts",
            name: "a matching identity and lake",
            overrides: { path: "lakes/docs/ops/deploy.md" },
            expected: true,
        },
        {
            verdict: "refuses",
            name: "a missing identity",
            overrides: {},
            expected: false,
        },
        {
            verdict: "refuses",
            name: "a missing resolved lake",
            overrides: {
                path: "lakes/docs/ops/deploy.md",
                lake: null,
            },
            expected: false,
        },
        {
            verdict: "refuses",
            name: "a different lake",
            overrides: { path: "lakes/other/ops/deploy.md" },
            expected: false,
        },
    ];

    for (const { verdict, name, overrides, expected } of cases) {
        it(`${verdict} ${name}`, () => {
            // Act & Assert
            assert.equal(
                operationMatchesChangedDocument(operation(overrides), document),
                expected,
            );
        });
    }
});
