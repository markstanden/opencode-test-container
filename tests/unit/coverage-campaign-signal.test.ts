/**
 * The CLI's SIGINT handler, in its own file so the mutation audit can exclude
 * exactly one test.
 *
 * This test emits `SIGINT` into its own process. Under Stryker's tap runner the
 * runner installs a signal hook first, and that hook calls
 * `process.exit(128 + signalNumber)`; an emitted signal carries no number, so
 * the hook throws and aborts the whole audit. The handler is real and this test
 * still proves it in the normal suite; the audit excludes this file alone rather
 * than the 68 lifecycle tests beside it.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

import { SKILLS, frozenFixture, invoke } from "../support/campaign-fixtures.ts";

/** Interrupt one in-flight invocation through the signal handler under test. */
async function invokeThenInterrupt(argv: readonly string[]): Promise<{
    code: number;
    out: string;
    err: string;
}> {
    const running = invoke(argv);
    process.emit("SIGINT");
    return running;
}

describe("CLI run reporting", () => {
    it("cancels a dry run through its signal handler", async () => {
        // Arrange
        const made = await frozenFixture(SKILLS);

        try {
            // Act
            const result = await invokeThenInterrupt([
                "run",
                "--root",
                made.root,
                "--dry-run",
            ]);

            // Assert
            assert.equal(result.code, 0, result.err);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });
});
