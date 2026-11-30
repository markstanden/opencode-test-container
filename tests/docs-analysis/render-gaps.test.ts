import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { escapeCell } from "../../src/evaluators/docs/analysis/render.ts";

describe("table escaping variants", () => {
    const cells: ReadonlyArray<readonly [string, unknown, string]> = [
        ["absent", null, "null"],
        ["undefined", undefined, "undefined"],
        ["an object", { a: 1 }, "[object Object]"],
        ["a CRLF newline", "a\r\nb", "a b"],
        ["surrounding spaces", "  spaced  ", "spaced"],
    ];

    for (const [name, value, expected] of cells) {
        it(`renders ${name} as a single-line cell`, () => {
            // Act & Assert
            assert.equal(escapeCell(value), expected);
        });
    }
});
