import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    cleanupContainer,
    mountProblems,
    ownedContainerName,
    runContainer,
    type ContainerPlan,
} from "../../src/adapters/podman/container.ts";
import type { CommandResult } from "../../src/adapters/process.ts";

const IMAGE_ID = `sha256:${"a".repeat(64)}`;

/** One accepted process result. */
const accepted: CommandResult = {
    status: 0,
    signal: null,
    stdout: "",
    stderr: "",
    timedOut: false,
    error: null,
};

/** A minimal valid plan. */
function plan(overrides: Partial<ContainerPlan> = {}): ContainerPlan {
    return {
        imageId: IMAGE_ID,
        mounts: [],
        workdir: "/workspace",
        network: "none",
        argv: ["opencode", "run"],
        envNames: [],
        envFile: null,
        timeoutMs: 1000,
        ...overrides,
    };
}

describe("container mount validation", () => {
    let work = "";

    before(() => {
        work = mkdtempSync(join(tmpdir(), "otc-podman-container-"));
        mkdirSync(join(work, "source"));
        mkdirSync(join(work, "other"));
    });

    after(() => {
        rmSync(work, { recursive: true, force: true });
    });

    it("requires absolute sources and targets", () => {
        // Arrange
        const relativeSource = join("relative", "source");

        // Act
        const problems = mountProblems([
            {
                source: relativeSource,
                target: "relative-target",
                readOnly: false,
            },
        ]);

        // Assert
        assert.match(
            problems.join("; "),
            new RegExp(
                `mount ${relativeSource} -> relative-target must use absolute paths`,
            ),
        );
    });

    it("requires the source to exist", () => {
        // Arrange
        const missing = join(work, "missing");

        // Act
        const problems = mountProblems([
            { source: missing, target: "/workspace", readOnly: false },
        ]);

        // Assert
        assert.match(problems.join("; "), /does not exist/);
    });

    it("refuses a duplicate mount target", () => {
        // Act
        const problems = mountProblems([
            {
                source: join(work, "source"),
                target: "/workspace",
                readOnly: false,
            },
            {
                source: join(work, "other"),
                target: "/workspace",
                readOnly: true,
            },
        ]);

        // Assert
        assert.match(problems.join("; "), /duplicate mount target \/workspace/);
    });

    it("refuses a read-write mount nested under a read-only one", () => {
        // Act
        const problems = mountProblems([
            {
                source: join(work, "source"),
                target: "/workspace",
                readOnly: true,
            },
            {
                source: join(work, "other"),
                target: "/workspace/nested",
                readOnly: false,
            },
        ]);

        // Assert
        assert.match(
            problems.join("; "),
            /read-write mount \/workspace\/nested sits under a read-only mount/,
        );
    });

    it("accepts sibling targets that share a prefix", () => {
        // Act
        const problems = mountProblems([
            {
                source: join(work, "source"),
                target: "/workspace",
                readOnly: true,
            },
            {
                source: join(work, "other"),
                target: "/workspace-extra",
                readOnly: false,
            },
        ]);

        // Assert
        assert.deepEqual(problems, []);
    });
});

describe("container dispatch boundary", () => {
    it("skips Podman entirely when the signal is already aborted", async () => {
        // Arrange
        const calls: string[][] = [];
        const run = async (command: string, args: readonly string[]) => {
            calls.push([command, ...args]);
            return accepted;
        };
        const controller = new AbortController();
        controller.abort();

        // Act
        const result = await runContainer(
            plan({ signal: controller.signal }),
            run,
        );

        // Assert
        assert.equal(result.error, "not started: signal already aborted");
        assert.deepEqual(calls, []);
    });

    it("refuses an invalid mount plan before invoking Podman", async () => {
        // Arrange
        const calls: string[][] = [];
        const run = async (command: string, args: readonly string[]) => {
            calls.push([command, ...args]);
            return accepted;
        };

        // Act
        const result = await runContainer(
            plan({
                mounts: [
                    {
                        source: "relative",
                        target: "/workspace",
                        readOnly: false,
                    },
                ],
            }),
            run,
        );

        // Assert
        assert.equal(result.error, "invalid mount plan");
        assert.match(result.stderr, /must use absolute paths/);
        assert.deepEqual(calls, []);
    });

    it("threads the bounded timeout, stdin and signal to the process adapter", async () => {
        // Arrange
        const work = mkdtempSync(join(tmpdir(), "otc-podman-run-"));
        const controller = new AbortController();
        let seen:
            | {
                  command: string;
                  args: readonly string[];
                  options: unknown;
              }
            | undefined;
        const run = async (
            command: string,
            args: readonly string[],
            options?: unknown,
        ) => {
            seen = { command, args, options };
            return accepted;
        };

        try {
            // Act
            await runContainer(
                plan({
                    mounts: [
                        { source: work, target: "/workspace", readOnly: true },
                    ],
                    timeoutMs: 4321,
                    stdin: "prompt",
                    signal: controller.signal,
                }),
                run,
            );

            // Assert
            assert.equal(seen?.command, "podman");
            assert.deepEqual(seen?.args, [
                "run",
                "--rm",
                "-i",
                "--network",
                "none",
                "--userns=keep-id",
                "--read-only",
                "--cap-drop=ALL",
                "--security-opt=no-new-privileges",
                "--tmpfs",
                "/tmp:rw,nosuid,size=768m",
                "--tmpfs",
                "/agent-home:rw,nosuid,size=768m,mode=1777",
                "--mount",
                `type=bind,src=${work},dst=/workspace,ro`,
                "--workdir",
                "/workspace",
                IMAGE_ID,
                "opencode",
                "run",
            ]);
            const options = seen?.options as {
                timeoutMs: number;
                stdinText: string;
                signal: AbortSignal;
            };
            assert.equal(options.timeoutMs, 4321);
            assert.equal(options.stdinText, "prompt");
            assert.equal(options.signal, controller.signal);
        } finally {
            rmSync(work, { recursive: true, force: true });
        }
    });

    it("stops and removes its owned container after a failed dispatch", async () => {
        // Arrange
        const calls: string[][] = [];
        const run = async (command: string, args: readonly string[]) => {
            calls.push([command, ...args]);
            return args[0] === "run" ? { ...accepted, status: 1 } : accepted;
        };

        // Act
        await runContainer(plan({ name: "otc-camp-s1-abc" }), run);

        // Assert
        assert.deepEqual(calls.slice(1), [
            ["podman", "stop", "-t", "2", "otc-camp-s1-abc"],
            ["podman", "rm", "-f", "otc-camp-s1-abc"],
        ]);
    });

    it("never touches an unnamed container after a failed dispatch", async () => {
        // Arrange
        const calls: string[][] = [];
        const run = async (command: string, args: readonly string[]) => {
            calls.push([command, ...args]);
            return args[0] === "run" ? { ...accepted, status: 1 } : accepted;
        };

        // Act
        await runContainer(plan(), run);

        // Assert
        assert.equal(calls.length, 1);
    });

    it("leaves its owned container alone after a successful dispatch", async () => {
        // Arrange
        const calls: string[][] = [];
        const run = async (command: string, args: readonly string[]) => {
            calls.push([command, ...args]);
            return accepted;
        };

        // Act
        await runContainer(plan({ name: "otc-camp-s1-abc" }), run);

        // Assert
        assert.equal(calls.length, 1);
    });

    it("cleanup never throws and still attempts removal when stop fails", async () => {
        // Arrange
        const calls: string[][] = [];
        const run = async (command: string, args: readonly string[]) => {
            calls.push([command, ...args]);
            throw new Error("podman is gone");
        };

        // Act
        await cleanupContainer("otc-camp-s1-abc", run);

        // Assert
        assert.deepEqual(calls, [
            ["podman", "stop", "-t", "2", "otc-camp-s1-abc"],
            ["podman", "rm", "-f", "otc-camp-s1-abc"],
        ]);
    });
});

describe("owned container names", () => {
    // Why use assertion-in-loop here: each row is one identity shape the name must survive; the caller-supplied nonce is what makes it unique.
    for (const [campaign, attempt, nonce, expected] of [
        ["camp-1", "s1", "abc123", "otc-camp-1-s1-abc123"],
        ["camp/aign", "s 1", "n0", "otc-camp-aign-s-1-n0"],
        ["--lead/camp", "s1", "n", "otc-lead-camp-s1-n"],
    ] as const) {
        it(`builds a filesystem-safe name for ${campaign} and ${attempt}`, () => {
            // Act
            const name = ownedContainerName(campaign, attempt, nonce);

            // Assert
            assert.equal(name, expected);
        });
    }

    it("bounds an oversized identity before appending the nonce", () => {
        // Act
        const name = ownedContainerName("x".repeat(300), "s1", "nonce");

        // Assert
        assert.equal(name, `otc-${"x".repeat(180)}-nonce`);
        assert.match(name, /^[a-zA-Z0-9_.-]+$/);
    });
});
