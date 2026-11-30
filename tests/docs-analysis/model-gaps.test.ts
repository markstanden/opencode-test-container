import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseManifest } from "../../src/evaluators/docs/analysis/model.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const BASE = JSON.parse(
    readFileSync(
        join(HERE, "..", "fixtures", "docs-analysis", "manifests", "mini.json"),
        "utf8",
    ),
) as Record<string, unknown>;

/** A deep copy of the base manifest, optionally mutated. */
function manifest(mutate: (value: Record<string, unknown>) => void): unknown {
    const copy = JSON.parse(JSON.stringify(BASE)) as Record<string, unknown>;
    mutate(copy);
    return copy;
}

/** Assert one refusal fragment. */
function assertRefuses(
    mutate: (value: Record<string, unknown>) => void,
    fragment: string,
): void {
    const parsed = parseManifest(manifest(mutate));
    assert.equal(parsed.value, undefined);
    assert.ok(
        parsed.problems.some((problem) => problem.includes(fragment)),
        parsed.problems.join("; "),
    );
}

describe("manifest optional-field branches", () => {
    const refusals: ReadonlyArray<{
        readonly name: string;
        readonly mutate: (value: Record<string, unknown>) => void;
        readonly fragment: string;
    }> = [
        {
            name: "a blank campaign question",
            mutate: (value) => {
                (value.campaign as Record<string, unknown>).question = "";
            },
            fragment: "campaign.question",
        },
        {
            name: "a blank arm label",
            mutate: (value) => {
                (value.arms as Array<Record<string, unknown>>)[0]!.label = "";
            },
            fragment: "label must be a nonblank string",
        },
        {
            name: "a non-array arms container",
            mutate: (value) => {
                value.arms = "none";
            },
            fragment: "arms must be a nonempty array",
        },
        {
            name: "a non-object arm",
            mutate: (value) => {
                (value.arms as unknown[])[0] = "arm";
            },
            fragment: "arms[0] must be an object",
        },
        {
            name: "a blank arm identity",
            mutate: (value) => {
                (value.arms as Array<Record<string, unknown>>)[0]!.id = "";
            },
            fragment: "arms[0].id",
        },
        {
            name: "an unknown evidence layout",
            mutate: (value) => {
                (value.evidence as Record<string, unknown>).layout = "unknown";
            },
            fragment: "evidence.layout",
        },
        {
            name: "an unknown evidence input key",
            mutate: (value) => {
                (value.evidence as Record<string, unknown>).inputs = { bad: 1 };
            },
            fragment: "evidence.inputs.bad",
        },
        {
            name: "an array evidence inputs container",
            mutate: (value) => {
                (value.evidence as Record<string, unknown>).inputs = [];
            },
            fragment: "evidence.inputs must be an object",
        },
        {
            name: "an undeclared result root",
            mutate: (value) => {
                const roots = (value.evidence as Record<string, unknown>)
                    .resultRoots as Record<string, unknown>;
                roots.C = "c/results";
            },
            fragment: "not a declared arm",
        },
        {
            name: "a traversal evidence input",
            mutate: (value) => {
                (value.evidence as Record<string, unknown>).inputs = {
                    attempts: "../escape.json",
                };
            },
            fragment: "evidence.inputs.attempts",
        },
        {
            name: "an unknown selection policy",
            mutate: (value) => {
                (value.assessment as Record<string, unknown>).selectionPolicy =
                    "unknown";
            },
            fragment: "selectionPolicy",
        },
        {
            name: "an unknown guardrail kind",
            mutate: (value) => {
                (value.policy as Record<string, unknown>).guardrails = [
                    { id: "g", kind: "unknown", requirement: "r" },
                ];
            },
            fragment: "guardrails[0].kind",
        },
        {
            name: "a control arm outside the declared arms",
            mutate: (value) => {
                const selection = (value.policy as Record<string, unknown>)
                    .selection as Record<string, unknown>;
                selection.controlArm = "Z";
            },
            fragment: "controlArm",
        },
        {
            name: "an empty sensitivity grid",
            mutate: (value) => {
                (value.policy as Record<string, unknown>).sensitivity = {
                    usefulWeights: [],
                    transientPenalties: [1],
                };
            },
            fragment: "sensitivity",
        },
        {
            name: "a blank guardrail requirement",
            mutate: (value) => {
                (value.policy as Record<string, unknown>).guardrails = [
                    { id: "g", kind: "mutation-policy", requirement: "" },
                ];
            },
            fragment: "requirement",
        },
    ];

    for (const { name, mutate, fragment } of refusals) {
        it(`refuses ${name}`, () => {
            // Act & Assert
            assertRefuses(mutate, fragment);
        });
    }
});
