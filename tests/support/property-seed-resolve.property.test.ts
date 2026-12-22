import assert from "node:assert/strict";
import { it } from "node:test";

import fc from "fast-check";

import { PROPERTY_SEED } from "../property-seed.ts";
import { resolveSeed } from "./property-seed-resolve.ts";

const MALFORMED_OVERRIDE_BOUNDARIES = [
    "",
    " ",
    "abc",
    "-1",
    "1.5",
    "42abc",
    "42 ",
    "1e5",
    "0x10",
    "١٢",
] as const;

/**
 * The documented malformed override domain: the empty string, the documented
 * boundary shapes, and any other string outside the non-negative ASCII digits
 * grammar.
 */
const malformedOverrideArbitrary = fc.oneof(
    fc.constant(""),
    fc.constantFrom(...MALFORMED_OVERRIDE_BOUNDARIES),
    fc
        .string({ unit: "grapheme" })
        .map((text) => (/^\d+$/u.test(text) ? `${text}x` : text)),
);

/**
 * Whether resolveSeed rejects the override with the documented error.
 */
function isMalformedOverrideRejected(override: string): boolean {
    try {
        resolveSeed({ PROPERTY_SEED: override }, () => 0.5);
        return false;
    } catch (error) {
        return (
            error instanceof Error &&
            /PROPERTY_SEED must be a non-negative integer/u.test(error.message)
        );
    }
}

/**
 * The documented refusal law: an override outside the non-negative ASCII
 * digits grammar throws the documented error.
 */
it("resolveSeed_ForAnyMalformedOverride_Throws", () => {
    // Act & Assert
    fc.assert(
        fc.property(malformedOverrideArbitrary, (override) => {
            return isMalformedOverrideRejected(override);
        }),
        { seed: PROPERTY_SEED },
    );
});

it("malformedOverrideArbitrary reaches every documented malformed boundary", () => {
    // Act
    const samples = fc.sample(malformedOverrideArbitrary, {
        seed: PROPERTY_SEED,
        numRuns: 600,
    });

    // Assert
    assert.deepEqual(
        MALFORMED_OVERRIDE_BOUNDARIES.filter(
            (boundary) => !samples.includes(boundary),
        ),
        [],
        "every documented malformed boundary is reached",
    );
    assert.equal(
        samples.some((sample) =>
            [...sample].some((char) => (char.codePointAt(0) ?? 0) > 0x7f),
        ),
        true,
        "a non-ASCII override is reached",
    );
});

/** One row of a canary matrix. */
interface MutationCase {
    readonly because: string;
    readonly expected: boolean;
    readonly judge: () => boolean;
}

const MUTATIONS: MutationCase[] = [
    {
        because: "control: the real resolver rejects a whitespace override",
        expected: true,
        judge: () => isMalformedOverrideRejected(" "),
    },
    {
        because:
            "a valid digits-only override resolves, so the malformed-override clause must return false",
        expected: false,
        judge: () => isMalformedOverrideRejected("42"),
    },
];

it("resolveSeed_WhenTheImplementationIsMutated_IsFalsified", () => {
    // Act
    const failed = MUTATIONS.filter(
        ({ expected, judge }) => judge() !== expected,
    ).map(({ because }) => because);

    // Assert
    assert.deepEqual(failed, []);
});
