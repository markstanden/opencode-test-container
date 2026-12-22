import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { PROPERTY_SEED } from "../property-seed.ts";
import { PROPERTY_PIN, resolveSeed } from "./property-seed-resolve.ts";

describe("resolveSeed", () => {
    it("honours an explicit PROPERTY_SEED override", () => {
        // Act
        const seed = resolveSeed({ PROPERTY_SEED: "42" }, () => 0.5);

        // Assert
        assert.equal(seed, 42);
    });

    it("honours a zero override", () => {
        // Act
        const seed = resolveSeed({ PROPERTY_SEED: "0" }, () => 0.5);

        // Assert
        assert.equal(seed, 0);
    });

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
        assert.equal(seed, Math.floor(0.75 * 0x7fffffff));
    });

    it("rotates the local seed with each draw", () => {
        // Arrange
        const first = resolveSeed({}, () => 0.1);

        // Act
        const second = resolveSeed({}, () => 0.9);

        // Assert
        assert.notEqual(first, second);
    });

    it("rejects an empty override", () => {
        // Act & Assert
        assert.throws(
            () => resolveSeed({ PROPERTY_SEED: "" }, () => 0.5),
            /PROPERTY_SEED must be a non-negative integer/u,
        );
    });

    it("rejects a non-numeric override", () => {
        // Act & Assert
        assert.throws(
            () => resolveSeed({ PROPERTY_SEED: "abc" }, () => 0.5),
            /PROPERTY_SEED must be a non-negative integer/u,
        );
    });

    it("rejects a negative override", () => {
        // Act & Assert
        assert.throws(
            () => resolveSeed({ PROPERTY_SEED: "-1" }, () => 0.5),
            /PROPERTY_SEED must be a non-negative integer/u,
        );
    });

    it("rejects a decimal override", () => {
        // Act & Assert
        assert.throws(
            () => resolveSeed({ PROPERTY_SEED: "1.5" }, () => 0.5),
            /PROPERTY_SEED must be a non-negative integer/u,
        );
    });

    it("provides a non-negative integer seed for this run", () => {
        // Act
        const seed = PROPERTY_SEED;

        // Assert
        assert.equal(Number.isInteger(seed), true);
        assert.ok(seed >= 0);
        assert.ok(seed < 0x7fffffff);
    });
});
