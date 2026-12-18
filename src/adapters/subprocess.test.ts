import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "./subprocess.ts";

// Why use process-spawn here: the subprocess adapter's contract is to launch a child process; the test spawns the running node binary to observe its streams and exit status.
test("spawn exposes a child's stdout and exit status", async () => {
    // Arrange
    const child = spawn({
        command: process.execPath,
        args: ["-e", 'process.stdout.write("out"); process.exit(3)'],
        options: { stdio: ["ignore", "pipe", "pipe"] },
    });
    let stdout = "";
    child.stdout?.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
    });

    // Act
    const status = await new Promise<number | null>((resolve) => {
        child.on("close", (code) => resolve(code));
    });

    // Assert
    assert.equal(stdout, "out");
    assert.equal(status, 3);
});
