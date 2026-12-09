import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    readLegacyManifest,
    readLegacySchedule,
} from "../../src/legacy/prod014.ts";

describe("prod014 schedule adapter", () => {
    it("keeps stamps and scenario ids while mapping new field names", () => {
        // Act
        const parsed = readLegacySchedule({
            campaign: "pd-20261111",
            generator: "declared pair order",
            slots: [
                {
                    slot: 1,
                    pairId: "P01",
                    repetition: 0,
                    scenario: "R01",
                    arm: "A",
                    stamp: "pd-A-r0-R01",
                },
                {
                    slot: 2,
                    pairId: "P01",
                    repetition: 0,
                    scenario: "R01",
                    arm: "B",
                    stamp: "pd-B-r0-R01",
                },
            ],
        });
        // Assert
        assert.equal(parsed.ok, true);
        if (!parsed.ok) return;
        assert.equal(parsed.value.legacyCampaignId, "pd-20261111");
        assert.equal(parsed.value.slots[0]?.slot.slotId, "pd-A-r0-R01");
        assert.equal(parsed.value.slots[0]?.legacyScenario, "R01");
        assert.equal(parsed.value.slots[0]?.slot.caseId, "R01");
        assert.equal(parsed.value.slots[0]?.slot.repetitionId, "r0");
    });

    it("refuses a duplicate stamp instead of renaming it", () => {
        // Act
        const parsed = readLegacySchedule({
            campaign: "c",
            slots: [
                {
                    slot: 1,
                    pairId: "P01",
                    repetition: 0,
                    scenario: "R01",
                    arm: "A",
                    stamp: "same",
                },
                {
                    slot: 2,
                    pairId: "P01",
                    repetition: 0,
                    scenario: "R01",
                    arm: "B",
                    stamp: "same",
                },
            ],
        });
        // Assert
        assert.equal(parsed.ok, false);
    });
});

describe("prod014 schedule refusals", () => {
    /** One complete frozen slot. */
    const slot = {
        slot: 1,
        pairId: "P01",
        repetition: 0,
        scenario: "R01",
        arm: "A",
        stamp: "pd-A-r0-R01",
    };

    // Why not use property here: each row is a distinct refusal shape from the reader's documented diagnostics; a generator would have to invent the message text.
    for (const [name, value, pattern] of [
        ["a non-object schedule", null, /must be an object/],
        ["a missing campaign id", { slots: [slot] }, /has no campaign id/],
        ["an empty slot list", { campaign: "c", slots: [] }, /has no slots/],
        [
            "a slot that is not an object",
            { campaign: "c", slots: [null] },
            /slot\[0\] is not an object/,
        ],
        [
            "a slot position below the floor",
            { campaign: "c", slots: [{ ...slot, slot: 0 }] },
            /slot\[0\]\.slot must be an integer >= 1/,
        ],
        [
            "a negative repetition",
            { campaign: "c", slots: [{ ...slot, repetition: -1 }] },
            /slot\[0\]\.repetition must be an integer >= 0/,
        ],
        [
            "a blank scenario id",
            { campaign: "c", slots: [{ ...slot, scenario: "" }] },
            /slot\[0\]\.scenario is missing/,
        ],
    ] as const) {
        it(`refuses ${name}`, () => {
            // Act
            const parsed = readLegacySchedule(value);

            // Assert
            assert.equal(parsed.ok, false);
            assert.equal(
                parsed.ok
                    ? ""
                    : parsed.problems.some((problem) => pattern.test(problem)),
                true,
                parsed.ok ? "" : parsed.problems.join("; "),
            );
        });
    }
});

describe("prod014 manifest refusals", () => {
    // Why not use property here: each row is a distinct malformed manifest shape with its own documented diagnostic; preserving history depends on refusing precisely.
    for (const [name, value, pattern] of [
        ["a non-object manifest", null, /must be an object/],
        [
            "a missing campaign block",
            { schemaVersion: 1 },
            /has no campaign block/,
        ],
        [
            "a missing campaign id",
            { schemaVersion: 1, campaign: {} },
            /has no campaign id/,
        ],
        [
            "arms that are not an array",
            { schemaVersion: 1, campaign: { id: "c" }, arms: {} },
            /arms must be an array/,
        ],
        [
            "an arm without an id",
            { schemaVersion: 1, campaign: { id: "c" }, arms: [{}] },
            /arm\[0\] is malformed/,
        ],
        [
            "scenarios that are not an array",
            { schemaVersion: 1, campaign: { id: "c" }, scenarios: {} },
            /scenarios must be an array/,
        ],
        [
            "a scenario without a kind",
            {
                schemaVersion: 1,
                campaign: { id: "c" },
                scenarios: [{ id: "R1" }],
            },
            /scenario\[0\] is malformed/,
        ],
    ] as const) {
        it(`refuses ${name}`, () => {
            // Act
            const parsed = readLegacyManifest(value);

            // Assert
            assert.equal(parsed.ok, false);
            assert.equal(
                parsed.ok
                    ? ""
                    : parsed.problems.some((problem) => pattern.test(problem)),
                true,
                parsed.ok ? "" : parsed.problems.join("; "),
            );
        });
    }

    it("defaults absent optional fields instead of inventing them", () => {
        // Act
        const parsed = readLegacyManifest({
            schemaVersion: 1,
            campaign: { id: "pd-fresh", question: 7 },
        });

        // Assert
        assert.equal(parsed.ok, true);
        if (!parsed.ok) return;
        assert.equal(parsed.value.question, null);
        assert.deepEqual(parsed.value.arms, []);
        assert.deepEqual(parsed.value.scenarios, []);
    });
});

describe("prod014 manifest adapter", () => {
    it("preserves scenario-specific blocks verbatim", () => {
        // Arrange
        const block = {
            id: "R02",
            kind: "update",
            mutationPolicy: { allowed: ["work/src/**"] },
        };
        // Act
        const parsed = readLegacyManifest({
            schemaVersion: 1,
            campaign: { id: "pd-fresh", question: "q" },
            arms: [{ id: "A", label: "native" }],
            scenarios: [block],
        });
        // Assert
        assert.equal(parsed.ok, true);
        if (!parsed.ok) return;
        assert.deepEqual(parsed.value.scenarios[0]?.legacy, {
            mutationPolicy: { allowed: ["work/src/**"] },
        });
    });

    it("refuses an unknown schema version", () => {
        // Act
        const parsed = readLegacyManifest({ schemaVersion: 2 });
        // Assert
        assert.equal(parsed.ok, false);
    });
});
