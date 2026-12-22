import assert from "node:assert/strict";
import { it } from "node:test";

import fc from "fast-check";

import { displayValue } from "../../src/contracts/display.ts";
import { PROPERTY_SEED } from "../property-seed.ts";

/**
 * The documented primitive domain: strings, numbers (including non-finite
 * values), bigints, booleans, symbols, null and undefined.
 */
const primitiveArbitrary = fc.oneof(
    fc.string(),
    fc.integer(),
    fc.double(),
    fc.bigInt(),
    fc.boolean(),
    fc.string({ maxLength: 12 }).map((description) => Symbol(description)),
    fc.constantFrom(
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
    ),
    fc.constant(null),
    fc.constant(undefined),
);

/**
 * Whether displayValue renders the primitive with String()'s form.
 */
function hasPrimitiveStringForm(value: unknown, rendered: string): boolean {
    return rendered === String(value);
}

/**
 * The documented primitive-rendering law: every primitive value renders as
 * its String() form.
 */
it("displayValue_ForAnyPrimitive_MatchesString", () => {
    // Act & Assert
    fc.assert(
        fc.property(primitiveArbitrary, (value) => {
            return hasPrimitiveStringForm(value, displayValue(value));
        }),
        { seed: PROPERTY_SEED },
    );
});

it("primitiveArbitrary reaches every primitive category", () => {
    // Act
    const samples = fc.sample(primitiveArbitrary, {
        seed: PROPERTY_SEED,
        numRuns: 500,
    });

    // Assert
    assert.equal(
        samples.some((value) => typeof value === "string"),
        true,
        "a string is reached",
    );
    assert.equal(
        samples.some((value) => typeof value === "number"),
        true,
        "a number is reached",
    );
    assert.equal(
        samples.some(
            (value) => typeof value === "number" && !Number.isFinite(value),
        ),
        true,
        "a non-finite number is reached",
    );
    assert.equal(
        samples.some((value) => typeof value === "bigint"),
        true,
        "a bigint is reached",
    );
    assert.equal(
        samples.some((value) => typeof value === "boolean"),
        true,
        "a boolean is reached",
    );
    assert.equal(
        samples.some((value) => typeof value === "symbol"),
        true,
        "a symbol is reached",
    );
    assert.equal(
        samples.some((value) => value === null),
        true,
        "null is reached",
    );
    assert.equal(
        samples.some((value) => value === undefined),
        true,
        "undefined is reached",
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
        because: "control: a string renders as itself",
        expected: true,
        judge: () => hasPrimitiveStringForm("text", displayValue("text")),
    },
    {
        because: "control: null renders as null",
        expected: true,
        judge: () => hasPrimitiveStringForm(null, displayValue(null)),
    },
    {
        because: "control: zero renders as 0",
        expected: true,
        judge: () => hasPrimitiveStringForm(0, displayValue(0)),
    },
    {
        because: "control: undefined renders as undefined",
        expected: true,
        judge: () => hasPrimitiveStringForm(undefined, displayValue(undefined)),
    },
    {
        because:
            "collapsing a primitive to [object Object] must be rejected by the clause",
        expected: false,
        judge: () => hasPrimitiveStringForm("text", "[object Object]"),
    },
    {
        because: "a wrong number rendering must be rejected by the clause",
        expected: false,
        judge: () => hasPrimitiveStringForm(42, "41"),
    },
];

it("displayValue_WhenTheImplementationIsMutated_IsFalsified", () => {
    // Act
    const failed = MUTATIONS.filter(
        ({ expected, judge }) => judge() !== expected,
    ).map(({ because }) => because);

    // Assert
    assert.deepEqual(failed, []);
});
