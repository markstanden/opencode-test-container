import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("otc entry guard", () => {
    // Why use ambient-environment here: the test sets a controlled argv vector
    // and restores it in finally.
    it("does not treat an unresolvable argv[1] as a direct invocation", async () => {
        // Arrange
        const originalArgv = process.argv;
        const originalExitCode = process.exitCode;
        process.argv = [process.execPath, join(tmpdir(), "otc-absent-entry", "otc.ts")];
        try {
            // Act
            const mod = await import("../../src/cli/otc.ts");

            // Assert
            assert.equal(mod.COMMANDS.length, 12);
            assert.equal(process.exitCode, originalExitCode);
        } finally {
            process.argv = originalArgv;
            process.exitCode = originalExitCode;
        }
    });
});
