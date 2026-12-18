import test from "node:test";
import assert from "node:assert/strict";
import { error, log } from "./console.ts";

test("log writes one line to stdout", (t) => {
    // Arrange
    const spy = t.mock.method(console, "log", () => undefined);

    // Act
    log("hello");

    // Assert
    assert.deepEqual(spy.mock.calls[0]?.arguments, ["hello"]);
});

test("error writes one line to stderr", (t) => {
    // Arrange
    const spy = t.mock.method(console, "error", () => undefined);

    // Act
    error("otc: failed");

    // Assert
    assert.deepEqual(spy.mock.calls[0]?.arguments, ["otc: failed"]);
});
