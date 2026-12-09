import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    parseOpencodeVersion,
    resolveImage,
} from "../../src/adapters/podman/image.ts";
import type { CommandResult } from "../../src/adapters/process.ts";

const IMAGE = "localhost/otc-unit:latest";
const IMAGE_ID = `sha256:${"c".repeat(64)}`;

/** One accepted process result, overridable per call. */
function result(overrides: Partial<CommandResult> = {}): CommandResult {
    return {
        status: 0,
        signal: null,
        stdout: "",
        stderr: "",
        timedOut: false,
        error: null,
        ...overrides,
    };
}

/** A fake Podman that answers inspection and version probes separately. */
function fakePodman(options: {
    inspect?: CommandResult;
    version?: CommandResult;
}): {
    run: (command: string, args: readonly string[]) => Promise<CommandResult>;
    calls: string[][];
} {
    const calls: string[][] = [];
    return {
        calls,
        run: async (command, args) => {
            calls.push([command, ...args]);
            return args.includes("inspect")
                ? (options.inspect ?? result({ stdout: `${IMAGE_ID}\n` }))
                : (options.version ?? result({ stdout: "opencode v2.2.6\n" }));
        },
    };
}

describe("opencode version extraction", () => {
    // Why not use property here: each row is a distinct observed CLI output shape, including the refusal case; a generator would only restate the expected table.
    for (const [stdout, expected] of [
        ["opencode v2.2.6\n", "2.2.6"],
        ["2.2.6\n", "2.2.6"],
        ["opencode 2.2.6-beta.1\n", "2.2.6-beta.1"],
        ["no version here\n", null],
    ] as const) {
        it(`extracts ${String(expected)} from ${JSON.stringify(stdout.trim())}`, () => {
            // Act
            const version = parseOpencodeVersion(stdout);

            // Assert
            assert.equal(version, expected);
        });
    }
});

describe("image resolution", () => {
    it("reports an inspection refusal instead of a mutable tag", async () => {
        // Arrange
        const podman = fakePodman({
            inspect: result({ status: 1, stderr: "no such image\n" }),
        });

        // Act
        const resolved = await resolveImage(IMAGE, "2.2.6", podman.run);

        // Assert
        assert.equal(resolved.ok, false);
        assert.match(
            resolved.ok ? "" : resolved.problem,
            /cannot inspect image localhost\/otc-unit:latest: no such image/,
        );
    });

    it("refuses output that is not an immutable image id", async () => {
        // Arrange
        const podman = fakePodman({
            inspect: result({ stdout: "localhost/otc-unit:latest\n" }),
        });

        // Act
        const resolved = await resolveImage(IMAGE, "2.2.6", podman.run);

        // Assert
        assert.equal(resolved.ok, false);
        assert.match(
            resolved.ok ? "" : resolved.problem,
            /did not report an immutable id/,
        );
    });

    it("refuses an image that cannot report its OpenCode version", async () => {
        // Arrange
        const podman = fakePodman({
            version: result({ status: 1, stderr: "opencode: not found\n" }),
        });

        // Act
        const resolved = await resolveImage(IMAGE, "2.2.6", podman.run);

        // Assert
        assert.equal(resolved.ok, false);
        assert.match(
            resolved.ok ? "" : resolved.problem,
            /did not report an OpenCode version: opencode: not found/,
        );
    });

    it("refuses exit-zero output that carries no parsable version", async () => {
        // Arrange
        const podman = fakePodman({
            version: result({ stdout: "opencode (development build)\n" }),
        });

        // Act
        const resolved = await resolveImage(IMAGE, "2.2.6", podman.run);

        // Assert
        assert.equal(resolved.ok, false);
        assert.match(
            resolved.ok ? "" : resolved.problem,
            /did not report an OpenCode version: no output/,
        );
    });

    it("refuses a version that differs from the declared campaign version", async () => {
        // Arrange
        const podman = fakePodman({
            version: result({ stdout: "opencode v2.2.6\n" }),
        });

        // Act
        const resolved = await resolveImage(IMAGE, "2.2.5", podman.run);

        // Assert
        assert.equal(resolved.ok, false);
        assert.match(
            resolved.ok ? "" : resolved.problem,
            /contains OpenCode 2\.2\.6, campaign declares 2\.2\.5/,
        );
    });

    it("normalises a bare digest and records the verified version", async () => {
        // Arrange
        const podman = fakePodman({
            inspect: result({ stdout: `${"d".repeat(64)}\n` }),
            version: result({ stdout: "opencode v2.2.6\n" }),
        });

        // Act
        const resolved = await resolveImage(IMAGE, "2.2.6", podman.run);

        // Assert
        assert.equal(resolved.ok, true);
        if (!resolved.ok) return;
        assert.deepEqual(resolved.image, {
            image: IMAGE,
            imageId: `sha256:${"d".repeat(64)}`,
            opencodeVersion: "2.2.6",
            containerCli: "podman",
        });
        assert.deepEqual(podman.calls[1]?.slice(0, 8), [
            "podman",
            "run",
            "--rm",
            "--network",
            "none",
            "--entrypoint",
            "opencode",
            `sha256:${"d".repeat(64)}`,
        ]);
    });
});
