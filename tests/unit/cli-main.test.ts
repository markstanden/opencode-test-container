import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    chmodSync,
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
    defaultOptions,
    handlerFailure,
    main,
    printRunSummary,
    UsageError,
} from "../../src/cli/otc.ts";
import { prepareCampaign } from "../../src/campaign/prepare.ts";
import { freezeCampaign } from "../../src/campaign/freeze.ts";
import { parseLedger } from "../../src/campaign/ledger.ts";
import { runCommand, type CommandResult } from "../../src/adapters/process.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(HERE, "..", "fixtures", "docs-campaign");
const IMAGE_ID = `sha256:${"e".repeat(64)}`;

/** A fake Podman that resolves the image identity and OpenCode version. */
const fakeImage = async (
    command: string,
    args: readonly string[],
): Promise<CommandResult> => {
    assert.equal(command, "podman");
    return {
        status: 0,
        signal: null,
        stdout: args.includes("inspect")
            ? `${IMAGE_ID}\n`
            : "opencode v2.2.6\n",
        stderr: "",
        timedOut: false,
        error: null,
    };
};

/** Copy the docs fixture into a disposable directory. */
function fixtureCopy(): { dir: string; campaignPath: string } {
    const dir = mkdtempSync(join(tmpdir(), "otc-cli-main-"));
    cpSync(FIXTURE, dir, { recursive: true });
    return { dir, campaignPath: join(dir, "campaign.json") };
}

/** A prepared and frozen campaign root the CLI can read. */
async function frozenRoot(): Promise<{ dir: string; root: string }> {
    const fixture = fixtureCopy();
    const root = join(fixture.dir, "root");
    const prepared = prepareCampaign(fixture.campaignPath, root);
    if (!prepared.ok) assert.fail(prepared.problems.join("; "));
    const frozen = await freezeCampaign(root, fakeImage as typeof runCommand);
    if (!frozen.ok) assert.fail(frozen.problems.join("; "));
    return { dir: fixture.dir, root };
}

/** Run one command in-process while capturing its two output streams. */
async function invoke(argv: string[]): Promise<{
    code: number;
    out: string;
    err: string;
}> {
    const out: string[] = [];
    const err: string[] = [];
    const log = console.log;
    const error = console.error;
    console.log = (...parts: unknown[]) => {
        out.push(parts.map(String).join(" "));
    };
    console.error = (...parts: unknown[]) => {
        err.push(parts.map(String).join(" "));
    };
    try {
        return {
            code: await main(argv),
            out: out.join("\n"),
            err: err.join("\n"),
        };
    } finally {
        console.log = log;
        console.error = error;
    }
}

/** Capture one in-process call's stderr while keeping the return value. */
function withCapturedError<T>(run: () => T): { value: T; err: string } {
    const err: string[] = [];
    const error = console.error;
    console.error = (...parts: unknown[]) => {
        err.push(parts.map(String).join(" "));
    };
    try {
        return { value: run(), err: err.join("\n") };
    } finally {
        console.error = error;
    }
}

describe("otc handler failures", () => {
    // Why not use property here: each row is a distinct error class (usage,
    // unknown selector, operational, non-Error); the contract is the documented
    // exit-code mapping, not a numeric law.
    for (const [label, error, code, message] of [
        ["a usage error", new UsageError("bad flag"), 2, "bad flag"],
        [
            "an unknown slot selector",
            new Error("unknown slotId s9"),
            2,
            "unknown slotId s9",
        ],
        [
            "an operational error",
            new Error("podman missing"),
            1,
            "podman missing",
        ],
        ["a non-error throw", "boom", 1, "boom"],
    ] as const) {
        it(`maps ${label} to exit ${code}`, () => {
            // Act
            const { value, err } = withCapturedError(() =>
                handlerFailure(error),
            );

            // Assert
            assert.equal(value, code);
            assert.equal(err, `otc: ${message}`);
        });
    }
});

describe("otc run summary", () => {
    // Why use debug-output here: the subject is printRunSummary's console
    // output; console.log is captured and restored in finally.
    it("prints a completed slot as ran", () => {
        // Arrange
        const options = defaultOptions({ campaign: null, root: null });
        options.dryRun = false;
        const out: string[] = [];
        const log = console.log;
        console.log = (...parts: unknown[]) => {
            out.push(parts.map(String).join(" "));
        };
        try {
            // Act
            printRunSummary(
                { ok: true, ran: ["s1"], refused: [], problems: [] },
                options,
            );
        } finally {
            console.log = log;
        }

        // Assert
        assert.deepEqual(out, ["ran s1"]);
    });
});

describe("otc command line surface", () => {
    it("prints the documented usage for help", async () => {
        // Act
        const result = await invoke(["--help"]);

        // Assert
        assert.equal(result.code, 0);
        assert.match(result.out, /Usage: otc <command> \[options\]/);
    });

    it("prints the package version", async () => {
        // Act
        const result = await invoke(["--version"]);

        // Assert
        assert.equal(result.code, 0);
        assert.match(result.out.trim(), /^\d+\.\d+\.\d+$/);
    });

    it("refuses an unknown command as a usage error", async () => {
        // Act
        const result = await invoke(["launch"]);

        // Assert
        assert.equal(result.code, 2);
        assert.match(result.err, /otc: unknown command launch/);
        assert.match(result.err, /Usage: otc <command>/);
    });
});

describe("otc validate and prepare", () => {
    it("validates a campaign and prints its JSON summary", async () => {
        // Arrange
        const fixture = fixtureCopy();

        try {
            // Act
            const result = await invoke([
                "validate",
                "--campaign",
                fixture.campaignPath,
                "--json",
            ]);

            // Assert
            assert.equal(result.code, 0, result.err);
            const summary = JSON.parse(result.out) as {
                ok: boolean;
                campaignId: string;
                slots: number;
            };
            assert.equal(summary.ok, true);
            assert.equal(summary.campaignId, "docs-unit");
            assert.equal(summary.slots, 3);
        } finally {
            rmSync(fixture.dir, { recursive: true, force: true });
        }
    });

    it("refuses a campaign that cannot be read", async () => {
        // Arrange
        const fixture = fixtureCopy();

        try {
            // Act
            const result = await invoke([
                "validate",
                "--campaign",
                join(fixture.dir, "absent.json"),
            ]);

            // Assert
            assert.equal(result.code, 2);
            assert.match(result.err, /otc: /);
        } finally {
            rmSync(fixture.dir, { recursive: true, force: true });
        }
    });

    it("stages an immutable campaign root", async () => {
        // Arrange
        const fixture = fixtureCopy();
        const root = join(fixture.dir, "root");

        try {
            // Act
            const result = await invoke([
                "prepare",
                "--campaign",
                fixture.campaignPath,
                "--root",
                root,
            ]);

            // Assert
            assert.equal(result.code, 0, result.err);
            assert.equal(
                existsSync(join(root, "prepare", "manifest.json")),
                true,
            );
        } finally {
            rmSync(fixture.dir, { recursive: true, force: true });
        }
    });
});

describe("otc delivery and freeze", () => {
    it("reports an intact staged payload", async () => {
        // Arrange
        const { dir, root } = await frozenRoot();

        try {
            // Act
            const result = await invoke(["delivery-check", "--root", root]);

            // Assert
            assert.equal(result.code, 0, result.err);
            assert.match(result.out, /delivery intact/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a staged payload that changed after freezing", async () => {
        // Arrange
        const { dir, root } = await frozenRoot();
        const checker = join(
            root,
            "prepare",
            "primary-checks",
            "useful-write",
            "pass.mjs",
        );

        try {
            writeFileSync(
                checker,
                `${readFileSync(checker, "utf8")}\n// changed\n`,
                "utf8",
            );

            // Act
            const result = await invoke(["delivery-check", "--root", root]);

            // Assert
            assert.equal(result.code, 1);
            assert.match(result.err, /changed pass\.mjs/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    // Why use ambient-environment here: the test owns PATH to inject a fake
    // podman binary and restores it in finally.
    it("reports a fresh freeze after resolving the image", async () => {
        // Arrange
        const fixture = fixtureCopy();
        const root = join(fixture.dir, "root");
        const prepared = prepareCampaign(fixture.campaignPath, root);
        assert.equal(
            prepared.ok,
            true,
            prepared.ok ? "" : prepared.problems.join("; "),
        );
        const bin = join(fixture.dir, "bin");
        mkdirSync(bin);
        const podman = join(bin, "podman");
        writeFileSync(
            podman,
            `#!/bin/sh
case "$*" in
  *"image inspect"*) echo "sha256:${"e".repeat(64)}"; exit 0 ;;
  *) echo "opencode v2.2.6"; exit 0 ;;
esac
`,
            "utf8",
        );
        chmodSync(podman, 0o755);
        const originalPath = process.env.PATH;
        process.env.PATH = `${bin}:${originalPath ?? ""}`;
        try {
            // Act
            const result = await invoke(["freeze", "--root", root]);

            // Assert
            assert.equal(result.code, 0, result.err);
            assert.match(result.out, /^frozen: sha256:e+ \(2\.2\.6\)$/m);
        } finally {
            if (originalPath === undefined) delete process.env.PATH;
            else process.env.PATH = originalPath;
            rmSync(fixture.dir, { recursive: true, force: true });
        }
    });

    it("reports an already-frozen root without resolving the image again", async () => {
        // Arrange
        const { dir, root } = await frozenRoot();

        try {
            // Act
            const result = await invoke(["freeze", "--root", root]);

            // Assert
            assert.equal(result.code, 0, result.err);
            assert.match(result.out, /already frozen: sha256:/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe("otc run", () => {
    it("plans the whole schedule without dispatching", async () => {
        // Arrange
        const { dir, root } = await frozenRoot();

        try {
            // Act
            const result = await invoke(["run", "--root", root, "--dry-run"]);

            // Assert
            assert.equal(result.code, 0, result.err);
            assert.match(result.out, /planned useful-write/);
            assert.match(result.out, /planned restraint/);
            assert.match(result.out, /planned primary-failure/);
            assert.equal(existsSync(join(root, "evidence", "trials")), false);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses an unknown slot selector before dispatch", async () => {
        // Arrange
        const { dir, root } = await frozenRoot();

        try {
            // Act
            const result = await invoke([
                "run",
                "--root",
                root,
                "--slot",
                "no-such-slot",
            ]);

            // Assert
            assert.equal(result.code, 2);
            assert.match(result.err, /unknown slotId no-such-slot/);
            assert.equal(existsSync(join(root, "evidence", "trials")), false);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe("otc judge and assess", () => {
    it("refuses to judge a slot with no recorded trial", async () => {
        // Arrange
        const { dir, root } = await frozenRoot();

        try {
            // Act
            const result = await invoke(["judge", "--root", root, "--dry-run"]);

            // Assert
            assert.equal(result.code, 1);
            assert.match(result.err, /slot useful-write has no recorded trial/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("reports the unrun schedule as skipped, not assessed", async () => {
        // Arrange
        const { dir, root } = await frozenRoot();

        try {
            // Act
            const result = await invoke(["assess", "--root", root]);

            // Assert
            assert.equal(result.code, 0, result.err);
            assert.match(result.out, /assessed 0: pass 0, fail 0/);
            assert.match(
                result.out,
                /slot useful-write has not run; no assessment written/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe("otc closure and reporting", () => {
    it("appends closure once and is idempotent", async () => {
        // Arrange
        const { dir, root } = await frozenRoot();

        try {
            // Arrange: the first closure is the precondition for the retry.
            const first = await invoke(["close", "--root", root]);

            // Act
            const second = await invoke(["close", "--root", root]);

            // Assert
            assert.equal(first.code, 0, first.err);
            assert.equal(second.code, 0, second.err);
            assert.match(first.out, /closed at/);
            assert.match(second.out, /already closed at/);
            const closes = parseLedger(
                readFileSync(join(root, "evidence", "ATTEMPTS.jsonl"), "utf8"),
            ).events.filter((entry) => entry.event === "close");
            assert.equal(closes.length, 1);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses to analyse without a fresh output directory", async () => {
        // Arrange
        const { dir, root } = await frozenRoot();

        try {
            // Act
            const result = await invoke(["analyse", "--root", root]);

            // Assert
            assert.equal(result.code, 2);
            assert.match(result.err, /analyse needs --out <fresh-directory>/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("renders the report after closure", async () => {
        // Arrange
        const { dir, root } = await frozenRoot();
        const out = join(dir, "report");

        try {
            assert.equal((await invoke(["close", "--root", root])).code, 0);

            // Act
            const result = await invoke([
                "analyse",
                "--root",
                root,
                "--out",
                out,
            ]);

            // Assert
            assert.equal(result.code, 0, result.err);
            assert.match(result.out, /# OTC report — docs-unit/);
            assert.equal(existsSync(join(out, "report.json")), true);
            assert.equal(existsSync(join(out, "report.md")), true);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("reports a closed campaign as machine-readable status", async () => {
        // Arrange
        const { dir, root } = await frozenRoot();

        try {
            assert.equal((await invoke(["close", "--root", root])).code, 0);

            // Act
            const result = await invoke(["status", "--root", root, "--json"]);

            // Assert
            assert.equal(result.code, 0, result.err);
            const status = JSON.parse(result.out) as {
                state: string;
                campaignId: string;
            };
            assert.equal(status.state, "closed");
            assert.equal(status.campaignId, "docs-unit");
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses status for a missing root", async () => {
        // Arrange
        const fixture = fixtureCopy();

        try {
            // Act
            const result = await invoke([
                "status",
                "--root",
                join(fixture.dir, "absent"),
                "--json",
            ]);

            // Assert
            assert.equal(result.code, 1);
            const status = JSON.parse(result.out) as { state: string };
            assert.equal(status.state, "blocked");
        } finally {
            rmSync(fixture.dir, { recursive: true, force: true });
        }
    });
});
