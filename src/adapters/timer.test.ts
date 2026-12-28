import test from "node:test";
import assert from "node:assert/strict";
import { after, sleepSync } from "./timer.ts";

test("after invokes the callback once the delay elapses", (t) => {
    // Arrange
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let fired = false;
    after(25, () => {
        fired = true;
    });

    // Act
    t.mock.timers.tick(25);

    // Assert
    assert.equal(fired, true);
});

// Why use multi-statement-act here: cancelling the timer and then advancing the mocked clock are one controlled-time behaviour.
test("after cancellation prevents the callback from running", (t) => {
    // Arrange
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let fired = false;
    const cancel = after(25, () => {
        fired = true;
    });

    // Act
    cancel();
    t.mock.timers.tick(25);

    // Assert
    assert.equal(fired, false);
});

// Why use sleep here: the test verifies the synchronous wait adapter blocks for the requested delay.
test("sleepSync blocks for the requested delay", () => {
    // Arrange
    const started = process.hrtime.bigint();

    // Act
    sleepSync(25);

    // Assert
    const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
    assert.ok(elapsedMs >= 20, `sleepSync returned after ${elapsedMs}ms; expected at least 20ms`);
});
