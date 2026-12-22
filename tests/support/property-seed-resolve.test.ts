import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { PROPERTY_SEED } from "../property-seed.ts";
import { PROPERTY_PIN, resolveSeed } from "./property-seed-resolve.ts";

/** The error message an override produces, or null when accepted. */
function rejectionMessage(override: string): string | null {
    try {
        resolveSeed({ PROPERTY_SEED: override }, () => 0.5);
        return null;
    } catch (error) {
        return error instanceof Error ? error.message : null;
    }
}

describe("resolveSeed", () => {
    for (const [label, override] of [
        ["a positive override", "42"],
        ["a zero override", "0"],
    ] as const) {
        it(`honours ${label}`, () => {
            // Act
            const seed = resolveSeed({ PROPERTY_SEED: override }, () => 0.5);

            // Assert
            assert.equal(seed, Number(override));
        });
    }

    it("prefers an override over the CI pin", () => {
        // Act
        const seed = resolveSeed({ PROPERTY_SEED: "7", CI: "true" }, () => 0.5);

        // Assert
        assert.equal(seed, 7);
    });

    it("uses the committed pin on CI", () => {
        // Act
        const seed = resolveSeed({ CI: "true" }, () => 0.5);

        // Assert
        assert.equal(seed, PROPERTY_PIN);
    });

    it("uses the committed pin on Azure Pipelines", () => {
        // Act
        const seed = resolveSeed({ TF_BUILD: "True" }, () => 0.5);

        // Assert
        assert.equal(seed, PROPERTY_PIN);
    });

    it("draws a fresh non-negative integer locally", () => {
        // Act
        const seed = resolveSeed({}, () => 0.75);

        // Assert
        assert.equal(Number.isInteger(seed), true);
        assert.ok(seed >= 0);
    });

    it("rotates the local seed with each draw", () => {
        // Arrange
        const first = resolveSeed({}, () => 0.1);

        // Act
        const second = resolveSeed({}, () => 0.9);

        // Assert
        assert.notEqual(first, second);
    });

    it("rejects malformed overrides with the documented error", () => {
        // Act
        const messages = ["", "abc", "-1", "1.5"].map(rejectionMessage);

        // Assert
        assert.deepEqual(messages, [
            "PROPERTY_SEED must be a non-negative integer",
            "PROPERTY_SEED must be a non-negative integer",
            "PROPERTY_SEED must be a non-negative integer",
            "PROPERTY_SEED must be a non-negative integer",
        ]);
    });

    it("provides a non-negative integer seed for this run", () => {
        // Act
        const seed = PROPERTY_SEED;

        // Assert
        assert.equal(Number.isInteger(seed), true);
        assert.ok(seed >= 0);
    });
});
