import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

describe("otc entry crash handler", () => {
    // Why use ambient-environment here: the test sets a controlled argv vector
    // and restores it in finally.
    // Why use debug-output here: the test replaces console.log with a throwing
    // function to exercise the entry crash guard, then restores it in finally.
    it("prints the crash and exits 1 when the entry cannot report", async () => {
        // Arrange
        const originalArgv = process.argv;
        const originalLog = console.log;
        const originalError = console.error;
        const originalExitCode = process.exitCode;
        const stderr: string[] = [];
        process.argv = [
            process.execPath,
            fileURLToPath(new URL("../../src/cli/otc.ts", import.meta.url)),
            "--help",
        ];
        console.log = () => {
            throw new Error("stdout is closed");
        };
        console.error = (...parts: unknown[]) => {
            stderr.push(parts.map(String).join(" "));
        };
        try {
            // Act
            await import("../../src/cli/otc.ts");

            // Assert
            assert.equal(process.exitCode, 1);
            assert.match(stderr.join("\n"), /stdout is closed/);
        } finally {
            process.argv = originalArgv;
            console.log = originalLog;
            console.error = originalError;
            process.exitCode = originalExitCode;
        }
    });
});
