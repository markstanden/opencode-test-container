import test from "node:test";
import assert from "node:assert/strict";
import { now, nowIso, nowMs } from "./clock.ts";

const INSTANT = new Date("2026-01-02T03:04:05Z");

test("now returns the mocked current instant", (t) => {
    // Arrange
    t.mock.timers.enable({ apis: ["Date"], now: INSTANT });

    // Act
    const instant = now();

    // Assert
    assert.equal(instant.toISOString(), "2026-01-02T03:04:05.000Z");
});

test("nowIso returns the mocked instant as ISO text", (t) => {
    // Arrange
    t.mock.timers.enable({ apis: ["Date"], now: INSTANT });

    // Act
    const iso = nowIso();

    // Assert
    assert.equal(iso, "2026-01-02T03:04:05.000Z");
});

test("nowMs returns the mocked instant in milliseconds", (t) => {
    // Arrange
    t.mock.timers.enable({ apis: ["Date"], now: INSTANT });

    // Act
    const milliseconds = nowMs();

    // Assert
    assert.equal(milliseconds, INSTANT.getTime());
});
