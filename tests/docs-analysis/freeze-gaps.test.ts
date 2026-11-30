import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    freezeExperiment,
    sha256Text,
    type FreezeInput,
    type FrozenArm,
} from "../../src/evaluators/docs/analysis/freeze.ts";

const DESCRIPTION = "Record durable findings with the docs tool.";
const OTHER = `${DESCRIPTION} Prefer a durable note.`;

/** One clean arm. */
function arm(id: string, description = DESCRIPTION): FrozenArm {
    return {
        id,
        commit: `commit-${id}`,
        tree: `tree-${id}`,
        clean: true,
        descriptionChars: [...description].length,
        descriptionHash: sha256Text(description),
        deliveredChars: [...description].length,
        deliveredHash: sha256Text(description),
        annotationChars: 1,
        annotationHash: sha256Text("a"),
    };
}

/** A complete freeze input. */
function input(overrides: Partial<FreezeInput> = {}): FreezeInput {
    return {
        campaign: "pd-test",
        sourceRevision: "abc",
        sourceTree: "tree",
        imageId: "sha256:image",
        containerCli: "opencode 2.2.7",
        measurementSha256: sha256Text("m"),
        arms: [arm("A"), arm("B", OTHER)],
        files: [{ path: "a.json", sha256: sha256Text("a") }],
        inventories: [
            {
                path: "rubrics",
                files: [{ path: "rubrics/r.md", sha256: sha256Text("r") }],
            },
        ],
        stoppingRules: ["stop"],
        ceilings: { trial: 2, judge: 2 },
        started: false,
        frozen: false,
        ...overrides,
    };
}

/** Assert a refusal containing the fragment. */
function assertRefuses(
    overrides: Partial<FreezeInput>,
    fragment: string,
): void {
    const outcome = freezeExperiment(input(overrides));
    assert.equal(outcome.ok, false);
    if (outcome.ok) return;
    assert.ok(
        outcome.problems.some((problem) => problem.includes(fragment)),
        outcome.problems.join("; "),
    );
}

describe("freeze refusal branches", () => {
    const refusals: ReadonlyArray<
        readonly [string, Partial<FreezeInput>, string]
    > = [
        [
            "a started experiment",
            { started: true },
            "refusing to freeze after a launch",
        ],
        [
            "an already-frozen experiment",
            { frozen: true },
            "refusing to overwrite",
        ],
        [
            "a dirty arm",
            { arms: [{ ...arm("A"), clean: false }, arm("B", OTHER)] },
            "dirty",
        ],
        ["a single arm", { arms: [arm("A")] }, "at least two arms"],
        ["duplicate arm ids", { arms: [arm("A"), arm("A")] }, "distinct"],
        [
            "an identical arm delivery",
            { arms: [arm("A"), arm("B")] },
            "identical description",
        ],
        [
            "a delivered hash that differs",
            {
                arms: [
                    { ...arm("A"), deliveredHash: sha256Text("drift") },
                    arm("B", OTHER),
                ],
            },
            "delivered description differs",
        ],
        [
            "a delivered length that differs",
            {
                arms: [{ ...arm("A"), deliveredChars: 1 }, arm("B", OTHER)],
            },
            "delivered description length differs",
        ],
        [
            "a missing image identity",
            { imageId: null },
            "no container image identity",
        ],
        [
            "a missing CLI identity",
            { containerCli: null },
            "no container CLI identity",
        ],
        [
            "a missing measurement declaration",
            { measurementSha256: null },
            "no measurement declaration",
        ],
        ["missing ceilings", { ceilings: null }, "ceiling"],
        ["missing stopping rules", { stoppingRules: [] }, "stopping"],
        [
            "an empty inventory",
            { inventories: [{ path: "rubrics", files: [] }] },
            "is empty",
        ],
        [
            "an inventory entry outside its directory",
            {
                inventories: [
                    {
                        path: "rubrics",
                        files: [
                            {
                                path: "elsewhere/r.md",
                                sha256: sha256Text("r"),
                            },
                        ],
                    },
                ],
            },
            "outside rubrics",
        ],
        [
            "a blank inventory directory",
            { inventories: [{ path: " ", files: [] }] },
            "directory path",
        ],
        ["no immutable inputs", { files: [] }, "no immutable inputs"],
        [
            "a blank input path",
            { files: [{ path: " ", sha256: sha256Text("a") }] },
            "path and a hash",
        ],
        [
            "a blank input hash",
            { files: [{ path: "a.json", sha256: " " }] },
            "path and a hash",
        ],
        [
            "a blank image identity",
            { imageId: " " },
            "no container image identity",
        ],
        [
            "degenerate ceilings",
            { ceilings: { trial: 0, judge: 1 } },
            "ceilings",
        ],
    ];

    for (const [name, overrides, fragment] of refusals) {
        it(`refuses ${name}`, () => {
            // Act & Assert
            assertRefuses(overrides, fragment);
        });
    }

    it("deduplicates repeated file paths by path", () => {
        // Act
        const outcome = freezeExperiment(
            input({
                files: [
                    { path: "a.json", sha256: sha256Text("first") },
                    { path: "a.json", sha256: sha256Text("second") },
                ],
            }),
        );

        // Assert
        assert.equal(outcome.ok, true);
        if (!outcome.ok) return;
        assert.equal(outcome.record.files.length, 1);
        assert.equal(outcome.record.files[0]?.sha256, sha256Text("second"));
    });
});
