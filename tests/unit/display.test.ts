import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { displayValue } from "../../src/contracts/display.ts";

describe("displayValue", () => {
    it("renders a string like String()", () => {
        // Act
        const rendered = displayValue("text");

        // Assert
        assert.equal(rendered, "text");
    });

    it("renders a number like String()", () => {
        // Act
        const rendered = displayValue(42);

        // Assert
        assert.equal(rendered, "42");
    });

    it("renders undefined like String()", () => {
        // Act
        const rendered = displayValue(undefined);

        // Assert
        assert.equal(rendered, "undefined");
    });

    it("renders an object as compact JSON instead of [object Object]", () => {
        // Arrange / Act
        const rendered = displayValue({ state: "lost", quote: "line" });

        // Assert
        assert.equal(rendered, '{"state":"lost","quote":"line"}');
    });

    it("renders an array as compact JSON", () => {
        // Arrange / Act
        const rendered = displayValue([1, "two"]);

        // Assert
        assert.equal(rendered, '[1,"two"]');
    });
});
