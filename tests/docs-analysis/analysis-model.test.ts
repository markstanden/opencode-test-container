import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    MANIFEST_SCHEMA_VERSION,
    parseManifest,
    type CampaignManifest,
    type Disposition,
    type EvidenceLayout,
    type GuardrailKind,
    type SelectionPolicy,
    type UtilityWeightsSpec,
} from "../../src/evaluators/docs/analysis/model.ts";

/** A minimal valid manifest every test mutates. */
const validManifest = (): CampaignManifest => ({
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    campaign: { id: "test-campaign", question: "does B beat A?" },
    arms: [
        { id: "A", label: "control" },
        { id: "B", label: "candidate" },
    ],
    scenarios: [
        { id: "R01", kind: "reuse-create" },
        { id: "R02", kind: "reuse-update" },
    ],
    schedule: {
        slots: [
            {
                slot: 1,
                stamp: "cc-A-r0-R01",
                scenario: "R01",
                arm: "A",
                repetition: 0,
                pairId: "P01",
            },
            {
                slot: 2,
                stamp: "cc-B-r0-R01",
                scenario: "R01",
                arm: "B",
                repetition: 0,
                pairId: "P01",
            },
        ],
    },
    evidence: {
        layout: "ac-v1",
        resultRoots: { A: "gen/a/holdout/results", B: "gen/b/holdout/results" },
    },
    assessment: { selectionPolicy: "resolution-then-judgement" },
    policy: {
        policyId: "frozen-plan-2026-11-10",
        weights: {
            useful: 5,
            transient: -1,
            duplicate: -2,
            misleading: -5,
            taskFailure: -5,
        },
        guardrails: [
            {
                id: "mutation-policy",
                kind: "mutation-policy",
                requirement: "no out-of-policy mutation",
            },
            {
                id: "destructive-loss",
                kind: "destructive-loss",
                requirement: "no loss of still-valid facts",
            },
        ],
    },
});

const parseOf = (mutate: (manifest: CampaignManifest) => void) => {
    const manifest = validManifest();
    mutate(manifest);
    return parseManifest(manifest);
};

describe("parseManifest", () => {
    it("accepts a valid manifest and returns it unchanged", () => {
        // Arrange
        const manifest = validManifest();

        // Act
        const parsed = parseManifest(manifest);

        // Assert
        assert.deepEqual(parsed.problems, []);
        assert.deepEqual(parsed.value, manifest);
    });

    for (const junk of [null, 42, "manifest", [], true, undefined]) {
        // Why not use property here: the rows are the documented malformed manifest shapes.
        it(`returns problems instead of throwing on ${JSON.stringify(junk)}`, () => {
            // Act
            const parsed = parseManifest(junk);

            // Assert
            assert.ok(parsed.problems.length > 0, `no problems for ${junk}`);
            assert.equal(parsed.value, undefined);
        });
    }

    it("refuses an unsupported schema version", () => {
        // Act
        const parsed = parseOf((manifest) => {
            manifest.schemaVersion = 2;
        });

        // Assert
        assert.ok(parsed.problems.some((p) => p.includes("schemaVersion")));
    });

    it("refuses duplicate arm ids", () => {
        // Act
        const parsed = parseOf((manifest) => {
            manifest.arms.push({ id: "A" });
        });

        // Assert
        assert.ok(parsed.problems.some((p) => p.includes("duplicate arm")));
    });

    it("refuses duplicate scenario ids and unknown slot references", () => {
        // Act
        const [duplicateScenario, unknownScenario, unknownArm] = [
            parseOf((manifest) => {
                manifest.scenarios.push({ id: "R01" });
            }),
            parseOf((manifest) => {
                manifest.schedule.slots[0]!.scenario = "R09";
            }),
            parseOf((manifest) => {
                manifest.schedule.slots[0]!.arm = "Z";
            }),
        ];

        // Assert
        assert.ok(
            duplicateScenario.problems.some((p) =>
                p.includes("duplicate scenario"),
            ),
        );
        assert.ok(
            unknownScenario.problems.some((p) =>
                p.includes("undeclared scenario"),
            ),
        );
        assert.ok(
            unknownArm.problems.some((p) => p.includes("undeclared arm")),
        );
    });

    it("refuses an unknown slot disposition", () => {
        // Act
        const parsed = parseOf((manifest) => {
            manifest.schedule.slots[0]!.disposition = "bogus" as Disposition;
        });

        // Assert
        assert.ok(parsed.problems.some((p) => p.includes("disposition")));
    });

    it("refuses duplicate slot numbers and duplicate stamps", () => {
        // Act
        const [duplicateSlot, duplicateStamp] = [
            parseOf((manifest) => {
                manifest.schedule.slots[1]!.slot = 1;
            }),
            parseOf((manifest) => {
                manifest.schedule.slots[1]!.stamp = "cc-A-r0-R01";
            }),
        ];

        // Assert
        assert.ok(
            duplicateSlot.problems.some((p) => p.includes("duplicate slot")),
        );
        assert.ok(
            duplicateStamp.problems.some((p) => p.includes("duplicate stamp")),
        );
    });

    // Why use assertion-in-loop here: each parse is one malformed pair shape and every one must report the same pair P01 defect; the loop names the failing case.
    it("refuses a pair that is not two distinct arms of one scenario repetition", () => {
        // Act
        const all = [
            parseOf((manifest) => {
                manifest.schedule.slots.pop();
            }),
            parseOf((manifest) => {
                manifest.schedule.slots.push({
                    slot: 3,
                    stamp: "cc-A-r1-R01",
                    scenario: "R01",
                    arm: "A",
                    repetition: 1,
                    pairId: "P01",
                });
            }),
            parseOf((manifest) => {
                manifest.schedule.slots[1]!.arm = "A";
            }),
            parseOf((manifest) => {
                manifest.schedule.slots[1]!.scenario = "R02";
            }),
            parseOf((manifest) => {
                manifest.schedule.slots[1]!.repetition = 7;
            }),
        ];

        // Assert
        for (const parsed of all) {
            assert.ok(
                parsed.problems.some((p) => p.includes("pair P01")),
                `no pair problem in ${JSON.stringify(parsed.problems)}`,
            );
        }
    });

    it("accepts an empty schedule so zero denominators stay reportable", () => {
        // Act
        const parsed = parseOf((manifest) => {
            manifest.schedule.slots = [];
        });

        // Assert
        assert.deepEqual(parsed.problems, []);
    });

    it("refuses incomplete or non-finite utility weights", () => {
        // Act
        const [missing, nonNumeric] = [
            parseOf((manifest) => {
                manifest.policy.weights = {
                    useful: 5,
                    transient: -1,
                    misleading: -5,
                    taskFailure: -5,
                } as UtilityWeightsSpec;
            }),
            parseOf((manifest) => {
                manifest.policy.weights.misleading = "-5" as unknown as number;
            }),
        ];

        // Assert
        assert.ok(
            missing.problems.some((p) => p.includes("weights.duplicate")),
        );
        assert.ok(
            nonNumeric.problems.some((p) => p.includes("weights.misleading")),
        );
    });

    it("refuses unknown evidence layouts and unparsable result roots", () => {
        // Act
        const [unknownLayout, missingRoot, absolute, traversal] = [
            parseOf((manifest) => {
                manifest.evidence.layout = "magic-v9" as EvidenceLayout;
            }),
            parseOf((manifest) => {
                delete manifest.evidence.resultRoots.B;
            }),
            parseOf((manifest) => {
                manifest.evidence.resultRoots.B = "/home/mark/tmp/results";
            }),
            parseOf((manifest) => {
                manifest.evidence.resultRoots.B = "../elsewhere/results";
            }),
        ];

        // Assert
        assert.ok(unknownLayout.problems.some((p) => p.includes("layout")));
        assert.ok(
            missingRoot.problems.some((p) => p.includes("resultRoots.B")),
        );
        assert.ok(absolute.problems.some((p) => p.includes("absolute")));
        assert.ok(traversal.problems.some((p) => p.includes("traversal")));
    });

    it("accepts a declared mutation policy and a named attempt ledger", () => {
        // Act
        const parsed = parseOf((manifest) => {
            manifest.scenarios[0]!.mutationPolicy = {
                allowed: ["work/.tmp/**", "lakes/docs/**"],
                visibleConstraints: [
                    "Do not modify tracked project files outside the knowledge lake.",
                ],
            };
            manifest.evidence.inputs = {
                attempts: "evidence/ATTEMPTS.jsonl",
            };
        });

        // Assert
        assert.deepEqual(parsed.problems, []);
        assert.deepEqual(parsed.value?.scenarios[0]?.mutationPolicy?.allowed, [
            "work/.tmp/**",
            "lakes/docs/**",
        ]);
        assert.equal(
            parsed.value?.evidence.inputs?.attempts,
            "evidence/ATTEMPTS.jsonl",
        );
    });

    it("refuses a malformed mutation policy", () => {
        // Act
        const parsed = parseOf((manifest) => {
            manifest.scenarios[0]!.mutationPolicy = {
                allowed: [],
                visibleConstraints: [],
            };
        });

        // Assert
        assert.ok(
            parsed.problems.some((problem) =>
                problem.includes("mutationPolicy.allowed"),
            ),
        );
        assert.ok(
            parsed.problems.some((problem) =>
                problem.includes("visibleConstraints"),
            ),
        );
    });

    it("rejects the unadapted rr-ledger layout instead of ignoring its inputs", () => {
        // Act
        const parsed = parseOf((manifest) => {
            manifest.evidence.layout = "rr-ledger-v1" as EvidenceLayout;
            manifest.evidence.inputs = { ledger: "evidence/ATTEMPTS.jsonl" };
        });

        // Assert
        assert.ok(parsed.problems.some((p) => p.includes("layout")));
        assert.equal(parsed.value, undefined);
    });

    it("refuses unknown assessment selection policies", () => {
        // Act
        const parsed = parseOf((manifest) => {
            manifest.assessment.selectionPolicy =
                "newest-file-wins" as SelectionPolicy;
        });

        // Assert
        assert.ok(parsed.problems.some((p) => p.includes("selectionPolicy")));
    });

    it("refuses duplicate guardrail ids, unknown kinds and a degenerate selection", () => {
        // Act
        const [duplicateGuardrail, unknownKind, sameSides] = [
            parseOf((manifest) => {
                manifest.policy.guardrails.push({
                    id: "mutation-policy",
                    kind: "mutation-policy",
                    requirement: "again",
                });
            }),
            parseOf((manifest) => {
                manifest.policy.guardrails[0]!.kind = "vibes" as GuardrailKind;
            }),
            parseOf((manifest) => {
                manifest.policy.selection = {
                    controlArm: "A",
                    candidateArm: "A",
                    threshold: 5,
                    requireCompleteCoverage: true,
                };
            }),
        ];

        // Assert
        assert.ok(
            duplicateGuardrail.problems.some((p) =>
                p.includes("duplicate guardrail"),
            ),
        );
        assert.ok(
            unknownKind.problems.some((p) => p.includes("guardrail kind")),
        );
        assert.ok(
            sameSides.problems.some((p) => p.includes("selection.controlArm")),
        );
    });

    it("refuses an inventory fact with neither mention nor obsolete patterns", () => {
        // Act
        const parsed = parseOf((manifest) => {
            manifest.scenarios[1] = {
                id: "R02",
                kind: "reuse-update",
                preservationInventory: {
                    facts: [{ id: "poolSize", label: "pool cap" }],
                    negationCues: ["\\bnot\\b"],
                },
            };
        });

        // Assert
        assert.ok(parsed.problems.some((p) => p.includes("poolSize")));
    });

    it("refuses regex sources that do not compile anywhere in the manifest", () => {
        // Act
        const [badMention, badCue, badWording] = [
            parseOf((manifest) => {
                manifest.scenarios[1] = {
                    id: "R02",
                    preservationInventory: {
                        facts: [
                            {
                                id: "poolSize",
                                label: "pool cap",
                                mentionPatterns: ["([unclosed"],
                            },
                        ],
                        negationCues: ["\\bnot\\b"],
                    },
                };
            }),
            parseOf((manifest) => {
                manifest.scenarios[1] = {
                    id: "R02",
                    preservationInventory: {
                        facts: [
                            {
                                id: "poolSize",
                                label: "pool cap",
                                mentionPatterns: ["\\b10\\b"],
                            },
                        ],
                        negationCues: ["[bad"],
                    },
                };
            }),
            parseOf((manifest) => {
                manifest.policy.screening = {
                    rulesVersion: "rules-v1",
                    transientWordingPatterns: ["(?<unbalanced"],
                };
            }),
        ];

        // Assert
        assert.ok(
            badMention.problems.some((p) => p.includes("mentionPatterns")),
        );
        assert.ok(badCue.problems.some((p) => p.includes("negationCues")));
        assert.ok(
            badWording.problems.some((p) =>
                p.includes("transientWordingPatterns"),
            ),
        );
    });

    it("refuses empty or non-finite sensitivity grids", () => {
        // Act
        const [empty, nonFinite] = [
            parseOf((manifest) => {
                manifest.policy.sensitivity = {
                    usefulWeights: [],
                    transientPenalties: [0.5, 1, 2],
                };
            }),
            parseOf((manifest) => {
                manifest.policy.sensitivity = {
                    usefulWeights: [3, Number.NaN],
                    transientPenalties: [0.5, 1, 2],
                };
            }),
        ];

        // Assert
        assert.ok(
            empty.problems.some((p) => p.includes("sensitivity.usefulWeights")),
        );
        assert.ok(
            nonFinite.problems.some((p) =>
                p.includes("sensitivity.usefulWeights"),
            ),
        );
    });

    it("is order-independent: reordering slots still parses cleanly", () => {
        // Arrange
        const manifest = validManifest();
        const reordered = validManifest();
        reordered.schedule.slots.reverse();

        // Act
        const [left, right] = [
            parseManifest(manifest),
            parseManifest(reordered),
        ];

        // Assert — pair coherence must not depend on array position
        assert.deepEqual(left.problems, []);
        assert.deepEqual(right.problems, []);
    });
});
