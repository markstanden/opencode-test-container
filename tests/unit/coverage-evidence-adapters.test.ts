import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    chmodSync,
    closeSync,
    cpSync,
    mkdirSync,
    mkdtempSync,
    openSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
    captureProblems,
    decodeTrail,
    skillCalls,
} from "../../src/adapters/opencode/events.ts";
import {
    buildImage,
    containerDirectory,
} from "../../src/adapters/podman/image.ts";
import {
    environmentFileProblems,
    environmentFileText,
    opencodeConfig,
    opencodeRunArgs,
    writeJudgeConfigHome,
} from "../../src/adapters/opencode/runtime.ts";
import { runCommand, type CommandResult } from "../../src/adapters/process.ts";
import {
    assessmentProblems,
    assessmentShape,
    checkedAssessments,
} from "../../src/evidence/assessments.ts";
import { checkCapture } from "../../src/evidence/capture.ts";
import {
    containedEntry,
    isSafeRelativePath,
    readContainedDocuments,
    readContainedFile,
} from "../../src/evidence/containment.ts";
import { sha256Of } from "../../src/contracts/canonical.ts";
import { sha256Bytes } from "../../src/contracts/canonical.ts";
import { canonicalPath } from "../../src/evidence/paths.ts";
import type { Arm, Campaign, Slot } from "../../src/contracts/types.ts";
import type { LedgerEvent, LedgerRead } from "../../src/campaign/ledger.ts";
import type { PreparedManifest } from "../../src/campaign/prepare.ts";
import { prepareCampaign } from "../../src/campaign/prepare.ts";
import { freezeCampaign } from "../../src/campaign/freeze.ts";
import { runCampaign } from "../../src/campaign/run.ts";
import { assessCampaign } from "../../src/campaign/assess.ts";
import { closeCampaign } from "../../src/campaign/close.ts";
import { analyseCampaign } from "../../src/reporting/report.ts";
import type { ContainerPlan } from "../../src/adapters/podman/container.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const DOCS_FIXTURE = join(HERE, "..", "fixtures", "docs-campaign");
const SKILLS_FIXTURE = join(HERE, "..", "fixtures", "skill-basic");
const IMAGE_ID = `sha256:${"e".repeat(64)}`;

/** A disposable directory with prompt cleanup by the caller. */
function tempDirectory(prefix: string): string {
    return mkdtempSync(join(tmpdir(), prefix));
}

/** One completed answer event. */
function textEvent(text: string): string {
    return JSON.stringify({
        type: "text",
        sessionID: "ses_cover",
        messageID: "msg_cover",
        part: { type: "text", text },
    });
}

/** One accepted process result. */
function accepted(overrides: Partial<CommandResult> = {}): CommandResult {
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

/** A fake image resolver. */
const fakeImage = async (
    command: string,
    args: readonly string[],
): Promise<CommandResult> => {
    assert.equal(command, "podman");
    return args.includes("inspect")
        ? accepted({ stdout: `${IMAGE_ID}\n` })
        : accepted({ stdout: "opencode v2.2.6\n" });
};

/** A minimal, fully typed campaign for the runtime builders. */
function campaign(overrides: Partial<Campaign> = {}): Campaign {
    return {
        schemaVersion: 1,
        campaignId: "campaign",
        suite: { path: "suite.json" },
        subjects: [],
        schedule: { kind: "explicit", slots: [] },
        runtime: {
            image: "localhost/otc:latest",
            opencodeVersion: "2.2.6",
            provider: { route: "scripted", model: "scripted/subject" },
            timeoutMs: 1000,
            network: "none",
        },
        budgets: { trials: 1, judgeAttempts: 1 },
        assessment: { kind: "skill-activation" },
        ...overrides,
    };
}

/** One arm declaring plugin and instruction-free subjects. */
function arm(overrides: Partial<Arm> = {}): Arm {
    return { armId: "candidate", ...overrides };
}

describe("event decoding boundaries", () => {
    it("folds identity ids nested in an event part", () => {
        // Arrange
        const raw = JSON.stringify({
            type: "text",
            part: {
                type: "text",
                text: "Hi.",
                sessionID: "ses_nested",
                messageID: "msg_nested",
            },
        });

        // Act
        const trail = decodeTrail(`${raw}\n`);

        // Assert
        assert.deepEqual(trail.sessions, ["ses_nested"]);
        assert.deepEqual(trail.messages, ["msg_nested"]);
    });

    it("keeps a tool call whose state is not an object", () => {
        // Arrange
        const raw = JSON.stringify({
            type: "tool_use",
            part: { type: "tool", id: "call_1", tool: "skill" },
        });

        // Act
        const trail = decodeTrail(`${raw}\n`);

        // Assert
        assert.equal(trail.calls[0]?.status, null);
        assert.equal(trail.calls[0]?.input, null);
    });

    it("keys a tool part without an id by a stable unkeyed counter", () => {
        // Arrange
        const raw = JSON.stringify({
            type: "tool_use",
            part: {
                type: "tool",
                tool: "bash",
                state: { status: "completed" },
            },
        });

        // Act
        const trail = decodeTrail(`${raw}\n`);

        // Assert
        assert.equal(trail.calls[0]?.id, "unkeyed-1");
    });

    it("reports a skill call with no input identity and no output", () => {
        // Arrange
        const raw = JSON.stringify({
            type: "tool_use",
            part: {
                type: "tool",
                id: "call_skill",
                tool: "skill",
                state: { status: "completed" },
            },
        });

        // Act
        const trail = decodeTrail(`${raw}\n`);

        // Assert
        assert.deepEqual(skillCalls(trail), [
            {
                callId: "call_skill",
                requestedId: null,
                status: "completed",
                loaded: false,
            },
        ]);
    });

    it("reads a skill requested by name", () => {
        // Arrange
        const raw = JSON.stringify({
            type: "tool_use",
            part: {
                type: "tool",
                id: "call_name",
                tool: "skill",
                state: {
                    status: "completed",
                    input: { name: "otel-helper" },
                    output: "body",
                },
            },
        });

        // Act
        const trail = decodeTrail(`${raw}\n`);

        // Assert
        assert.equal(skillCalls(trail)[0]?.requestedId, "otel-helper");
    });

    it("falls back to the event itself when it carries no part", () => {
        // Arrange
        const raw = JSON.stringify({ type: "text", text: "Top level." });

        // Act
        const trail = decodeTrail(`${raw}\n`);

        // Assert
        assert.equal(trail.text, "Top level.\n");
        assert.equal(trail.textParts, 1);
    });

    it("ignores a step-finish event whose part is not an object", () => {
        // Arrange
        const raw = JSON.stringify({
            type: "step_finish",
            part: "not-an-object",
        });

        // Act
        const trail = decodeTrail(`${raw}\n`);

        // Assert
        assert.equal(trail.usage.reported, false);
        assert.equal(trail.usage.steps, 0);
    });

    it("treats a step-finish without a token object as partial", () => {
        // Arrange
        const raw = JSON.stringify({
            type: "step_finish",
            part: { type: "step-finish", cost: 0.5 },
        });

        // Act
        const trail = decodeTrail(`${raw}\n`);

        // Assert
        assert.deepEqual(trail.usage.coverage, {
            tokens: "partial",
            cost: "measured",
        });
    });

    it("reports a stream that ends on a non-answer part", () => {
        // Arrange
        const raw = JSON.stringify({
            type: "tool_use",
            part: { type: "tool", id: "call_1", tool: "bash", state: {} },
        });

        // Act
        const trail = decodeTrail(`${raw}\n`);

        // Assert
        assert.ok(
            captureProblems(trail).includes(
                "the trial stream did not end on an answer",
            ),
        );
    });
});

describe("checked capture boundaries", () => {
    /** A trial directory with consistent capture metadata. */
    function trial(
        options: {
            raw?: string;
            meta?: Record<string, unknown> | string | null;
            usage?: string | null;
        } = {},
    ): string {
        const dir = tempDirectory("otc-cov-capture-");
        const raw = options.raw ?? `${textEvent("Done.")}\n`;
        const trail = decodeTrail(raw);
        const base = {
            campaignId: "campaign",
            slotId: "slot",
            captureValid: true,
            captureProblems: [],
            exit: 0,
            timedOut: false,
            error: null,
            overflowed: false,
            events: trail.events,
            parseFailures: trail.parseFailures,
            textParts: trail.textParts,
            lastPartKind: trail.lastPartKind,
            answerSha256: sha256Bytes(trail.text),
        };
        writeFileSync(join(dir, "events.jsonl"), raw, "utf8");
        writeFileSync(join(dir, "answer.md"), trail.text, "utf8");
        if (options.meta !== null) {
            const meta =
                typeof options.meta === "string"
                    ? options.meta
                    : JSON.stringify({ ...base, ...options.meta });
            writeFileSync(join(dir, "meta.json"), meta, "utf8");
        }
        if (options.usage !== undefined && options.usage !== null) {
            writeFileSync(join(dir, "usage.json"), options.usage, "utf8");
        }
        return dir;
    }

    it("treats a metadata document that is not an object as unreadable", () => {
        // Arrange
        const dir = trial({ meta: "[]" });
        try {
            // Act
            const capture = checkCapture(dir);

            // Assert
            assert.equal(capture.state, "invalid");
            assert.ok(
                capture.problems.includes(
                    "capture metadata is missing or unreadable",
                ),
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("treats malformed metadata JSON as unreadable", () => {
        // Arrange
        const dir = trial({ meta: "{not json" });
        try {
            // Act
            const capture = checkCapture(dir);

            // Assert
            assert.equal(capture.meta, null);
            assert.ok(
                capture.problems.includes(
                    "capture metadata is missing or unreadable",
                ),
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("reports metadata bound to another campaign and slot", () => {
        // Arrange
        const dir = trial({
            meta: { campaignId: "other-campaign", slotId: "other-slot" },
        });
        try {
            // Act
            const problems = checkCapture(dir, {
                campaignId: "campaign",
                slotId: "slot",
            }).problems.join("; ");

            // Assert
            assert.match(problems, /capture belongs to a different campaign/);
            assert.match(problems, /capture belongs to a different slot/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a bound usage record that is missing", () => {
        // Arrange
        const dir = trial({ meta: { usageSha256: "abc" } });
        try {
            // Act
            const problems = checkCapture(dir).problems.join("; ");

            // Assert
            assert.match(problems, /the bound usage record is missing/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a bound usage record whose bytes changed", () => {
        // Arrange
        const dir = trial({
            meta: { usageSha256: sha256Bytes("original") },
            usage: "changed",
        });
        try {
            // Act
            const problems = checkCapture(dir).problems.join("; ");

            // Assert
            assert.match(
                problems,
                /the usage record does not match its bound identity/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a valid flag that still lists problems", () => {
        // Arrange
        const dir = trial({
            meta: { captureValid: true, captureProblems: ["recorded issue"] },
        });
        try {
            // Act
            const problems = checkCapture(dir).problems.join("; ");

            // Assert
            assert.match(
                problems,
                /metadata claims a valid capture but lists problems/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a non-empty container error", () => {
        // Arrange
        const dir = trial({ meta: { error: "container exploded" } });
        try {
            // Act
            const problems = checkCapture(dir).problems.join("; ");

            // Assert
            assert.match(problems, /container error: container exploded/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("reports an event stream with no metadata as incomplete", () => {
        // Arrange
        const dir = trial({ meta: null });
        try {
            // Act
            const capture = checkCapture(dir);

            // Assert
            assert.equal(capture.state, "invalid");
            assert.equal(capture.meta, null);
            assert.ok(
                capture.problems.includes(
                    "capture metadata is missing or unreadable",
                ),
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe("canonical evidence paths", () => {
    it("falls back to the unresolved ancestor when it cannot be resolved", () => {
        // Arrange: an open descriptor to a deleted file is a path that exists
        // but whose symlink target no longer resolves.
        const dir = tempDirectory("otc-cov-canonical-");
        const file = join(dir, "held.txt");
        writeFileSync(file, "x\n");
        const fd = openSync(file, "r");
        rmSync(file);
        try {
            const held = join("/proc/self/fd", String(fd));

            // Act
            const canonical = canonicalPath(held);

            // Assert
            assert.equal(canonical, held);
        } finally {
            closeSync(fd);
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe("contained evidence boundaries", () => {
    it("refuses an empty relative path", () => {
        // Act
        const safe = isSafeRelativePath("");

        // Assert
        assert.equal(safe, false);
    });

    it("refuses an absolute relative path", () => {
        // Act
        const safe = isSafeRelativePath("/etc/passwd");

        // Assert
        assert.equal(safe, false);
    });

    it("refuses a path containing a NUL", () => {
        // Act
        const safe = isSafeRelativePath("a\0b");

        // Assert
        assert.equal(safe, false);
    });

    it("refuses a root that is not a directory", () => {
        // Arrange
        const root = tempDirectory("otc-cov-file-root-");
        try {
            const file = join(root, "not-a-dir");
            writeFileSync(file, "x\n");

            // Act
            const read = readContainedFile(file, "child.txt");

            // Assert
            assert.equal(read.ok, false);
            assert.match(read.ok ? "" : read.problem, /is not a directory/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses a root that does not exist", () => {
        // Arrange
        const root = tempDirectory("otc-cov-missing-root-");
        try {
            const missing = join(root, "absent");

            // Act
            const read = readContainedFile(missing, "child.txt");

            // Assert
            assert.equal(read.ok, false);
            assert.match(read.ok ? "" : read.problem, /ENOENT|no such file/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses a path that normalises outside the root", () => {
        // Arrange
        const root = tempDirectory("otc-cov-escape-root-");
        try {
            mkdirSync(join(root, "docs"));

            // Act
            const read = readContainedFile(root, "../outside.txt");

            // Assert
            assert.equal(read.ok, false);
            assert.match(read.ok ? "" : read.problem, /outside/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses an absolute path before touching the root", () => {
        // Arrange
        const root = tempDirectory("otc-cov-abs-root-");
        try {
            // Act
            const entry = containedEntry(root, "/etc/passwd");

            // Assert
            assert.equal(entry.ok, false);
            assert.match(entry.ok ? "" : entry.problem, /safe relative path/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses a file where a contained directory is required", () => {
        // Arrange
        const root = tempDirectory("otc-cov-lake-file-");
        try {
            writeFileSync(join(root, "docs"), "not a directory\n");

            // Act
            const read = readContainedDocuments(root, "docs", (name) =>
                name.endsWith(".md"),
            );

            // Assert
            assert.equal(read.ok, false);
            assert.match(read.ok ? "" : read.problem, /is not a directory/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("reads documents directly under the root", () => {
        // Arrange
        const root = tempDirectory("otc-cov-lake-root-");
        try {
            writeFileSync(join(root, "review.md"), "inside\n");

            // Act
            const read = readContainedDocuments(root, "", (name) =>
                name.endsWith(".md"),
            );

            // Assert
            assert.deepEqual(read, {
                ok: true,
                documents: [{ path: "review.md", contents: "inside\n" }],
            });
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses a lake directory that normalises outside the root", () => {
        // Arrange
        const parent = tempDirectory("otc-cov-lake-escape-");
        try {
            const root = join(parent, "root");
            const external = join(parent, "external");
            mkdirSync(root);
            mkdirSync(external);
            writeFileSync(join(external, "secret.md"), "HOST_ONLY\n");

            // Act
            const read = readContainedDocuments(root, "../external", (name) =>
                name.endsWith(".md"),
            );

            // Assert
            assert.equal(read.ok, false);
            assert.match(read.ok ? "" : read.problem, /outside/);
        } finally {
            rmSync(parent, { recursive: true, force: true });
        }
    });

    it("refuses a lake directory that does not exist", () => {
        // Arrange
        const root = tempDirectory("otc-cov-lake-missing-");
        try {
            // Act
            const read = readContainedDocuments(root, "absent", (name) =>
                name.endsWith(".md"),
            );

            // Assert
            assert.equal(read.ok, false);
            assert.match(read.ok ? "" : read.problem, /ENOENT|no such file/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses a symlinked directory during a lake walk", () => {
        // Arrange
        const root = tempDirectory("otc-cov-lake-symlink-dir-");
        try {
            mkdirSync(join(root, "docs"));
            mkdirSync(join(root, "docs", "real"));
            writeFileSync(join(root, "docs", "real", "ok.md"), "x\n");
            symlinkSync("real", join(root, "docs", "alias"));

            // Act
            const read = readContainedDocuments(root, "docs", (name) =>
                name.endsWith(".md"),
            );

            // Assert
            assert.equal(read.ok, false);
            assert.match(read.ok ? "" : read.problem, /symlinked directory/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    // Why use process-spawn here: mkfifo builds the FIFO fixture whose symlink
    // target the lake walk must refuse without following it.
    it("refuses a symlink to a special file during a lake walk", () => {
        // Arrange
        const root = tempDirectory("otc-cov-lake-symlink-fifo-");
        try {
            mkdirSync(join(root, "docs"));
            const fifo = join(root, "docs", "pipe");
            assert.equal(spawnSync("mkfifo", [fifo]).status, 0);
            symlinkSync("pipe", join(root, "docs", "alias.md"));

            // Act
            const read = readContainedDocuments(root, "docs", (name) =>
                name.endsWith(".md"),
            );

            // Assert
            assert.equal(read.ok, false);
            assert.match(read.ok ? "" : read.problem, /special file/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses an unreadable regular file during a lake walk", () => {
        // Arrange
        const root = tempDirectory("otc-cov-lake-unreadable-");
        try {
            mkdirSync(join(root, "docs"));
            const file = join(root, "docs", "secret.md");
            writeFileSync(file, "x\n");
            chmodSync(file, 0o000);

            // Act
            const read = readContainedDocuments(root, "docs", (name) =>
                name.endsWith(".md"),
            );

            // Assert
            assert.equal(read.ok, false);
            assert.match(
                read.ok ? "" : read.problem,
                /EACCES|permission denied/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("classifies a missing entry without inventing a kind", () => {
        // Arrange
        const root = tempDirectory("otc-cov-entry-missing-");
        try {
            // Act
            const entry = containedEntry(root, "absent.txt");

            // Assert
            assert.deepEqual(entry, { ok: true, kind: "missing" });
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses a non-directory intermediate component", () => {
        // Arrange
        const root = tempDirectory("otc-cov-entry-nondir-");
        try {
            writeFileSync(join(root, "file.txt"), "x\n");

            // Act
            const entry = containedEntry(root, "file.txt/child");

            // Assert
            assert.equal(entry.ok, false);
            assert.match(
                entry.ok ? "" : entry.problem,
                /crosses a non-directory/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("descends through a contained directory symlink", () => {
        // Arrange
        const root = tempDirectory("otc-cov-entry-symlink-dir-");
        try {
            mkdirSync(join(root, "real"));
            writeFileSync(join(root, "real", "child.md"), "x\n");
            symlinkSync("real", join(root, "alias"));

            // Act
            const entry = containedEntry(root, "alias/child.md");

            // Assert
            assert.deepEqual(entry, { ok: true, kind: "file" });
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses a dangling symlink intermediate component", () => {
        // Arrange
        const root = tempDirectory("otc-cov-entry-dangling-dir-");
        try {
            symlinkSync("absent", join(root, "dangling"));

            // Act
            const entry = containedEntry(root, "dangling/child");

            // Assert
            assert.equal(entry.ok, false);
            assert.match(
                entry.ok ? "" : entry.problem,
                /dangling or unreadable symlink/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses a dangling symlink as the final component", () => {
        // Arrange
        const root = tempDirectory("otc-cov-entry-dangling-final-");
        try {
            symlinkSync("absent", join(root, "dangling.md"));

            // Act
            const entry = containedEntry(root, "dangling.md");

            // Assert
            assert.equal(entry.ok, false);
            assert.match(
                entry.ok ? "" : entry.problem,
                /dangling or unreadable symlink/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses a root that is not a directory in an entry read", () => {
        // Arrange
        const root = tempDirectory("otc-cov-entry-file-root-");
        try {
            const file = join(root, "file.txt");
            writeFileSync(file, "x\n");

            // Act
            const entry = containedEntry(file, "child");

            // Assert
            assert.equal(entry.ok, false);
            assert.match(entry.ok ? "" : entry.problem, /is not a directory/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});

describe("process boundaries", () => {
    // Why use process-spawn here: the guarded call is the real spawn, and the
    // boundary under test is how its failure is reported as data.
    it("reports a synchronous spawn failure as data", async () => {
        // Act
        const result = await runCommand(process.execPath, ["-e", ""], {
            cwd: 5 as unknown as string,
        });

        // Assert
        assert.equal(result.status, null);
        assert.match(result.error ?? "", /options\.cwd/);
    });

    // Why use process-spawn here: the grace-period timer only runs while a
    // real child survives SIGTERM, so the spawn is the behaviour under test.
    it("escalates to SIGKILL after the grace period", async () => {
        // Arrange: the timeout is long enough for the child to install its
        // handler, then the grace period itself is the measured behaviour.
        const script =
            "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);";

        // Act
        const result = await runCommand(process.execPath, ["-e", script], {
            timeoutMs: 500,
        });

        // Assert
        assert.equal(result.timedOut, true);
        assert.equal(result.signal, "SIGKILL");
    });

    // Why use process-spawn here: the cancellation hook runs after the child
    // exists, and this signal models the abort that arrives in that window.
    it("cancels a signal that aborts after the pre-launch check", async () => {
        // Arrange
        const controller = new AbortController();
        let reads = 0;
        const signal = new Proxy(controller.signal, {
            get(target, property) {
                if (property === "aborted") {
                    reads += 1;
                    return reads > 1;
                }
                const value = Reflect.get(target, property) as unknown;
                return typeof value === "function" ? value.bind(target) : value;
            },
        }) as AbortSignal;
        const script = "setInterval(() => {}, 1000);";

        // Act
        const result = await runCommand(process.execPath, ["-e", script], {
            signal,
            timeoutMs: 10_000,
        });

        // Assert
        assert.equal(result.timedOut, false);
        assert.equal(result.signal, "SIGTERM");
    });

    // Why use process-spawn here: the child streams repeatedly so a chunk
    // arrives after the cap, which is the branch being pinned.
    it("rejects every chunk after the byte cap", async () => {
        // Arrange
        const script =
            "for (let i = 0; i < 2000; i += 1) process.stdout.write('abcdefgh');";

        // Act
        const result = await runCommand(process.execPath, ["-e", script], {
            maxBuffer: 4,
        });

        // Assert
        assert.equal(result.overflowed, true);
        assert.equal(result.stdout, "");
    });

    // Why use process-spawn here: the child closes its stdin before reading,
    // which is the only way the guarded write reaches its error handler.
    it("tolerates a child that closes stdin before reading", async () => {
        // Arrange
        const script = "process.getBuiltinModule('node:fs').closeSync(0);";

        // Act
        const result = await runCommand(process.execPath, ["-e", script], {
            stdinText: "x".repeat(10_000_000),
            timeoutMs: 20_000,
        });

        // Assert
        assert.equal(result.status, 0);
        assert.equal(result.error, null);
    });
});

describe("opencode runtime builders", () => {
    it("maps plugins and carries the campaign permissions", () => {
        // Arrange
        const declared = campaign({ permissions: { bash: "deny" } });
        const subject = arm({
            plugins: [
                { id: "logger", path: "plugins/logger" },
                { id: "meter", path: "plugins/meter", options: { rate: 2 } },
            ],
        });

        // Act
        const config = opencodeConfig(declared, subject);

        // Assert
        assert.deepEqual(config.plugins, [
            { package: "/subjects/plugins/logger" },
            { package: "/subjects/plugins/meter", options: { rate: 2 } },
        ]);
        assert.deepEqual(config.permissions, { bash: "deny" });
    });

    it("omits plugins and permissions when none are declared", () => {
        // Act
        const config = opencodeConfig(campaign(), arm({ plugins: [] }));

        // Assert
        assert.deepEqual(config, {
            $schema: "https://opencode.ai/config.json",
            model: "scripted/subject",
        });
    });

    it("adds --print-logs and omits a stdin prompt", () => {
        // Act
        const args = opencodeRunArgs({
            model: "scripted/subject",
            title: "slot",
            prompt: null,
            printLogs: true,
        });

        // Assert
        assert.equal(args.includes("--print-logs"), true);
        assert.equal(args.includes("slot"), true);
        assert.equal(args.includes("json"), true);
    });

    it("writes a judge config home with the campaign permissions", () => {
        // Arrange
        const dir = tempDirectory("otc-cov-judge-home-");
        try {
            // Act
            const home = writeJudgeConfigHome(
                dir,
                campaign({ permissions: { edit: "allow" } }),
                "scripted/judge",
            );

            // Assert
            const written = JSON.parse(
                readFileSync(join(home, "opencode", "opencode.json"), "utf8"),
            ) as Record<string, unknown>;
            assert.equal(written.model, "scripted/judge");
            assert.deepEqual(written.permissions, { edit: "allow" });
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("accepts a portable passthrough name", () => {
        // Act
        const problems = environmentFileProblems(
            { OTC_TOKEN: "value" },
            ["OTC_TOKEN"],
            ["OTC_TOKEN"],
        );

        // Assert
        assert.deepEqual(problems, []);
    });

    it("reports an invalid passthrough name", () => {
        // Act
        const problems = environmentFileProblems({}, [], ["not a name"]);

        // Assert
        assert.deepEqual(problems, [
            "not a name is not a valid environment name",
        ]);
    });

    it("skips names absent from the environment", () => {
        // Act
        const text = environmentFileText({ A: "1" }, ["A", "B"]);

        // Assert
        assert.equal(text, "A=1\n");
    });
});

describe("podman image boundaries", () => {
    it("builds with explicit inputs and a fallback host identity", async () => {
        // Arrange
        const seen: string[][] = [];
        const run = async (
            _command: string,
            args: readonly string[],
        ): Promise<CommandResult> => {
            seen.push([...args]);
            return accepted();
        };
        const getuid = Object.getOwnPropertyDescriptor(process, "getuid");
        const getgid = Object.getOwnPropertyDescriptor(process, "getgid");
        try {
            Object.defineProperty(process, "getuid", {
                value: undefined,
                configurable: true,
            });
            Object.defineProperty(process, "getgid", {
                value: undefined,
                configurable: true,
            });

            // Act
            await buildImage(
                {
                    tag: "otc:test",
                    nodeBase: "node:26",
                    opencodeVersion: "2.2.6",
                },
                run,
            );

            // Assert
            const args = seen[0] ?? [];
            assert.equal(args.includes("NODE_BASE=node:26"), true);
            assert.equal(args.includes("HOST_UID=1000"), true);
            assert.equal(args.includes("HOST_GID=1000"), true);
        } finally {
            if (getuid !== undefined) {
                Object.defineProperty(process, "getuid", getuid);
            }
            if (getgid !== undefined) {
                Object.defineProperty(process, "getgid", getgid);
            }
        }
    });

    it("locates the packaged container directory", () => {
        // Act
        const directory = containerDirectory();

        // Assert
        assert.equal(directory, join(HERE, "..", "..", "container"));
    });
});

describe("checked assessment shapes", () => {
    let base: string | undefined;
    let manifest: PreparedManifest | undefined;

    before(() => {
        base = tempDirectory("otc-cov-assess-base-");
        cpSync(DOCS_FIXTURE, base, { recursive: true });
        const prepared = prepareCampaign(
            join(base, "campaign.json"),
            join(base, "root"),
        );
        assert.equal(
            prepared.ok,
            true,
            prepared.ok ? "" : prepared.problems.join("; "),
        );
        if (prepared.ok) manifest = prepared.manifest;
    });

    after(() => {
        if (base !== undefined) {
            rmSync(base, { recursive: true, force: true });
        }
    });

    /** The prepared manifest under test. */
    function prepared(): PreparedManifest {
        if (manifest === undefined) throw new Error("preparation failed");
        return manifest;
    }

    /** The first scheduled docs slot. */
    function slot(): Slot {
        const scheduled = prepared().campaign.schedule.slots[0];
        if (scheduled === undefined) throw new Error("no slot");
        return scheduled;
    }

    /** A complete evidence binding with nullable fields. */
    function evidence(
        overrides: Record<string, unknown> = {},
    ): Record<string, unknown> {
        return {
            captureSha256: null,
            metaSha256: null,
            toolsSha256: null,
            answerSha256: null,
            primarySha256: null,
            journalSha256: null,
            journalKeySha256: null,
            workspaceSha256: null,
            workspacePresent: false,
            workspaceSafe: true,
            ...overrides,
        };
    }

    /** A complete source-bound assessment record. */
    function boundRecord(
        overrides: Record<string, unknown> = {},
    ): Record<string, unknown> {
        const scheduled = slot();
        return {
            schemaVersion: 1,
            evaluatorVersion: 2,
            evidence: evidence(),
            kind: "docs-recording",
            campaignId: prepared().campaignId,
            slotId: scheduled.slotId,
            caseId: scheduled.caseId,
            armId: scheduled.armId,
            repetitionId: scheduled.repetitionId,
            attemptId: `deterministic-${scheduled.slotId}`,
            validity: "valid",
            outcome: "pass",
            reasons: [],
            assessedAt: "2026-01-01T00:00:00.000Z",
            answered: true,
            counts: {},
            ...overrides,
        };
    }

    it("accepts a complete source-bound record", () => {
        // Act
        const shape = assessmentShape(boundRecord(), slot(), prepared());

        // Assert
        assert.deepEqual(shape, { problems: [], historical: false });
    });

    it("accepts a legacy record and marks it historical", () => {
        // Arrange
        const record = boundRecord();
        delete record.evaluatorVersion;
        delete record.evidence;

        // Act
        const shape = assessmentShape(record, slot(), prepared());

        // Assert
        assert.deepEqual(shape, { problems: [], historical: true });
    });

    // Why not use property here: each row is a distinct refused shape with its
    // own message, not one law over generated records.
    const rows: ReadonlyArray<readonly [string, () => unknown, string]> = [
        ["a non-object", () => 42, "assessment is not an object"],
        [
            "a mixed legacy and bound format",
            () => {
                const record = boundRecord();
                delete record.evidence;
                return record;
            },
            "assessment mixes the legacy and source-bound formats",
        ],
        [
            "an unsupported schema version",
            () => boundRecord({ schemaVersion: 2 }),
            "unsupported assessment schemaVersion 2",
        ],
        [
            "an unrecognised kind",
            () => boundRecord({ kind: "mystery" }),
            "assessment kind is not recognised",
        ],
        [
            "a non-numeric evaluator version",
            () => boundRecord({ evaluatorVersion: "2" }),
            "assessment has no evaluator version",
        ],
        [
            "an unsupported evaluator version",
            () => boundRecord({ evaluatorVersion: 3 }),
            "unsupported evaluator version 3",
        ],
        [
            "an evidence binding that is not an object",
            () => boundRecord({ evidence: [] }),
            "evidence binding is not an object",
        ],
        [
            "a non-string evidence hash",
            () => boundRecord({ evidence: evidence({ captureSha256: 5 }) }),
            "evidence.captureSha256 must be a string or null",
        ],
        [
            "a non-boolean evidence flag",
            () =>
                boundRecord({
                    evidence: evidence({ workspacePresent: "yes" }),
                }),
            "evidence.workspacePresent must be a boolean",
        ],
        [
            "an unexpected evidence field",
            () => boundRecord({ evidence: evidence({ surprise: true }) }),
            "unexpected evidence field surprise",
        ],
        [
            "an unrecognised validity",
            () => boundRecord({ validity: "maybe" }),
            "assessment validity is not recognised",
        ],
        [
            "an unrecognised outcome",
            () => boundRecord({ outcome: "maybe" }),
            "assessment outcome is not recognised",
        ],
        [
            "reasons that are not strings",
            () => boundRecord({ reasons: [1] }),
            "assessment reasons are not a string array",
        ],
        [
            "no assessed timestamp",
            () => boundRecord({ assessedAt: "" }),
            "assessment has no assessedAt",
        ],
        [
            "no answered flag",
            () => boundRecord({ answered: "yes" }),
            "assessment has no answered flag",
        ],
        [
            "counts that are not an object",
            () => boundRecord({ counts: [] }),
            "assessment counts are not an object",
        ],
        [
            "a campaign identity that differs from the slot",
            () => boundRecord({ campaignId: "other" }),
            "assessment campaignId does not match the scheduled slot",
        ],
        [
            "an attempt identity that differs from the slot",
            () => boundRecord({ attemptId: "other" }),
            "assessment attemptId does not match the scheduled slot",
        ],
        [
            "an unexpected record field",
            () => boundRecord({ surprise: true }),
            "unexpected field surprise",
        ],
    ];

    for (const [name, make, expected] of rows) {
        it(`reports ${name}`, () => {
            // Act
            const shape = assessmentShape(make(), slot(), prepared());

            // Assert
            assert.ok(shape.problems.includes(expected));
        });
    }

    it("returns the same problems from the problem helper", () => {
        // Arrange
        const value = boundRecord({ validity: "maybe" });

        // Act
        const problems = assessmentProblems(value, slot(), prepared());

        // Assert
        assert.deepEqual(problems, ["assessment validity is not recognised"]);
    });

    it("refuses a record whose format mixes version and evidence the other way", () => {
        // Arrange
        const record = boundRecord();
        delete record.evaluatorVersion;

        // Act
        const shape = assessmentShape(record, slot(), prepared());

        // Assert
        assert.deepEqual(shape.problems, [
            "assessment mixes the legacy and source-bound formats",
        ]);
    });
});

describe("checked assessment ledger binding", () => {
    let base: string | undefined;
    let manifest: PreparedManifest | undefined;

    before(() => {
        base = tempDirectory("otc-cov-assess-rest-");
        cpSync(DOCS_FIXTURE, base, { recursive: true });
        const prepared = prepareCampaign(
            join(base, "campaign.json"),
            join(base, "root"),
        );
        assert.equal(
            prepared.ok,
            true,
            prepared.ok ? "" : prepared.problems.join("; "),
        );
        if (prepared.ok) manifest = prepared.manifest;
    });

    after(() => {
        if (base !== undefined) {
            rmSync(base, { recursive: true, force: true });
        }
    });

    /** The prepared manifest under test. */
    function prepared(): PreparedManifest {
        if (manifest === undefined) throw new Error("preparation failed");
        return manifest;
    }

    /** A fresh copy of the prepared root. */
    function copyRoot(): string {
        if (base === undefined) throw new Error("no base root");
        const dir = tempDirectory("otc-cov-assess-copy-");
        rmSync(dir, { recursive: true, force: true });
        cpSync(join(base, "root"), dir, { recursive: true });
        return dir;
    }

    /** The first scheduled docs slot. */
    function slot(): Slot {
        const scheduled = prepared().campaign.schedule.slots[0];
        if (scheduled === undefined) throw new Error("no slot");
        return scheduled;
    }

    /** A legacy assessment record, which carries no source binding. */
    function legacyRecord(): Record<string, unknown> {
        const scheduled = slot();
        return {
            schemaVersion: 1,
            kind: "docs-recording",
            campaignId: prepared().campaignId,
            slotId: scheduled.slotId,
            caseId: scheduled.caseId,
            armId: scheduled.armId,
            repetitionId: scheduled.repetitionId,
            attemptId: `deterministic-${scheduled.slotId}`,
            validity: "valid",
            outcome: "pass",
            reasons: [],
            assessedAt: "2026-01-01T00:00:00.000Z",
            answered: true,
            counts: {},
        };
    }

    /** Write one assessment record into a campaign root. */
    function writeRecord(root: string, value: unknown): void {
        const directory = join(root, "evidence", "assessments");
        mkdirSync(directory, { recursive: true });
        writeFileSync(
            join(directory, `${slot().slotId}.json`),
            typeof value === "string" ? value : JSON.stringify(value),
            "utf8",
        );
    }

    /** One assessment ledger event for the slot. */
    function event(
        record: Record<string, unknown>,
        overrides: Partial<LedgerEvent> = {},
    ): LedgerEvent {
        return {
            schemaVersion: 1,
            event: "assessment",
            at: "2026-01-01T00:05:00.000Z",
            campaignId: prepared().campaignId,
            slotId: slot().slotId,
            attemptId: record.attemptId,
            outcome: record.outcome,
            validity: record.validity,
            assessmentSha256: sha256Of(record),
            ...overrides,
        };
    }

    /** A ledger read carrying the supplied events. */
    function ledger(events: LedgerEvent[]): LedgerRead {
        return {
            state: "closed",
            events,
            problems: [],
            closedAt: "2026-01-01T00:10:00.000Z",
        };
    }

    /** The checked record for the slot. */
    function checked(root: string, events: LedgerEvent[]) {
        const records = checkedAssessments({
            root,
            manifest: prepared(),
            ledger: ledger(events),
        });
        const entry = records.records.find(
            (candidate) => candidate.slotId === slot().slotId,
        );
        if (entry === undefined) throw new Error("no checked record");
        return { entry, problems: records.problems };
    }

    it("reports a slot with no persisted assessment as missing", () => {
        // Arrange
        const root = copyRoot();
        try {
            // Act
            const { entry } = checked(root, []);

            // Assert
            assert.equal(entry.state, "missing");
            assert.equal(entry.record, null);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("reports unreadable assessment JSON as corrupt", () => {
        // Arrange
        const root = copyRoot();
        try {
            writeRecord(root, "{not json");

            // Act
            const { entry } = checked(root, []);

            // Assert
            assert.equal(entry.state, "corrupt");
            assert.match(entry.problems.join("; "), /not readable JSON/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("reports an unsupported schema as unsupported", () => {
        // Arrange
        const root = copyRoot();
        try {
            writeRecord(root, { ...legacyRecord(), schemaVersion: 2 });

            // Act
            const { entry } = checked(root, []);

            // Assert
            assert.equal(entry.state, "unsupported");
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("lists an assessment file that belongs to no scheduled slot", () => {
        // Arrange
        const root = copyRoot();
        try {
            mkdirSync(join(root, "evidence", "assessments"), {
                recursive: true,
            });
            writeFileSync(
                join(root, "evidence", "assessments", "stray.json"),
                "{}\n",
                "utf8",
            );

            // Act
            const { problems } = checked(root, []);

            // Assert
            assert.ok(
                problems.includes(
                    "unexpected assessment record evidence/assessments/stray.json",
                ),
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("reads a legacy record as valid, historical and limited", () => {
        // Arrange
        const root = copyRoot();
        try {
            const record = legacyRecord();
            writeRecord(root, record);

            // Act
            const { entry } = checked(root, [event(record)]);

            // Assert
            assert.equal(entry.state, "valid");
            assert.equal(entry.historical, true);
            assert.match(
                entry.limitations.join("; "),
                /no source-evidence binding/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses a record with no ledger binding", () => {
        // Arrange
        const root = copyRoot();
        try {
            writeRecord(root, legacyRecord());

            // Act
            const { entry } = checked(root, []);

            // Assert
            assert.equal(entry.state, "conflicting");
            assert.match(entry.problems.join("; "), /has no ledger binding/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses a ledger hash that does not match the record", () => {
        // Arrange
        const root = copyRoot();
        try {
            const record = legacyRecord();
            writeRecord(root, record);

            // Act
            const { entry } = checked(root, [
                event(record, { assessmentSha256: "f".repeat(64) }),
            ]);

            // Assert
            assert.match(
                entry.problems.join("; "),
                /does not match its ledger hash/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses an outcome that differs from its ledger event", () => {
        // Arrange
        const root = copyRoot();
        try {
            const record = legacyRecord();
            writeRecord(root, record);

            // Act
            const { entry } = checked(root, [
                event(record, { outcome: "fail" }),
            ]);

            // Assert
            assert.match(
                entry.problems.join("; "),
                /outcome differs from its ledger event/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses a validity that differs from its ledger event", () => {
        // Arrange
        const root = copyRoot();
        try {
            const record = legacyRecord();
            writeRecord(root, record);

            // Act
            const { entry } = checked(root, [
                event(record, { validity: "invalid" }),
            ]);

            // Assert
            assert.match(
                entry.problems.join("; "),
                /validity differs from its ledger event/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses an attempt that differs from its ledger event", () => {
        // Arrange
        const root = copyRoot();
        try {
            const record = legacyRecord();
            writeRecord(root, record);

            // Act
            const { entry } = checked(root, [
                event(record, { attemptId: "other-attempt" }),
            ]);

            // Assert
            assert.match(
                entry.problems.join("; "),
                /attempt differs from its ledger event/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses the same assessment bound twice", () => {
        // Arrange
        const root = copyRoot();
        try {
            const record = legacyRecord();
            writeRecord(root, record);
            const binding = event(record);

            // Act
            const { entry } = checked(root, [binding, binding]);

            // Assert
            assert.match(entry.problems.join("; "), /bound more than once/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses conflicting assessments bound twice", () => {
        // Arrange
        const root = copyRoot();
        try {
            const record = legacyRecord();
            writeRecord(root, record);

            // Act
            const { entry } = checked(root, [
                event(record),
                event(record, { assessmentSha256: "f".repeat(64) }),
            ]);

            // Assert
            assert.match(
                entry.problems.join("; "),
                /conflicting ledger bindings/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});

describe("report boundaries", () => {
    let base: string | undefined;

    before(async () => {
        base = tempDirectory("otc-cov-report-base-");
        cpSync(SKILLS_FIXTURE, base, { recursive: true });
        const root = join(base, "root");
        const prepared = prepareCampaign(join(base, "campaign.json"), root);
        assert.equal(
            prepared.ok,
            true,
            prepared.ok ? "" : prepared.problems.join("; "),
        );
        const frozen = await freezeCampaign(root, fakeImage as never);
        assert.equal(
            frozen.ok,
            true,
            frozen.ok ? "" : frozen.problems.join("; "),
        );
        const container = async (
            _plan: ContainerPlan,
        ): Promise<CommandResult> =>
            accepted({ stdout: `${textEvent("No activation.")}\n` });
        const ran = await runCampaign(root, {}, { runContainer: container });
        assert.equal(ran.ok, true, ran.problems.join("; "));
        const assessed = assessCampaign(root, {
            now: () => "2026-11-17T00:00:00.000Z",
        });
        assert.equal(assessed.ok, true, assessed.problems.join("; "));
        const closed = closeCampaign(root);
        assert.equal(
            closed.ok,
            true,
            closed.ok ? "" : closed.problems.join("; "),
        );
    });

    after(() => {
        if (base !== undefined) {
            rmSync(base, { recursive: true, force: true });
        }
    });

    /** A fresh copy of the closed campaign root. */
    function closedRoot(): string {
        if (base === undefined) throw new Error("no base root");
        const dir = tempDirectory("otc-cov-report-");
        rmSync(dir, { recursive: true, force: true });
        cpSync(join(base, "root"), dir, { recursive: true });
        return dir;
    }

    /** Rewrite one slot's assessment and ledger binding into the legacy shape. */
    function makeLegacy(root: string, slotId: string): void {
        const path = join(root, "evidence", "assessments", `${slotId}.json`);
        const record = JSON.parse(readFileSync(path, "utf8")) as Record<
            string,
            unknown
        >;
        delete record.evaluatorVersion;
        delete record.evidence;
        writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`, "utf8");
        const ledgerPath = join(root, "evidence", "ATTEMPTS.jsonl");
        const lines = readFileSync(ledgerPath, "utf8")
            .split("\n")
            .filter((line) => line !== "");
        const rewritten = lines.map((line) => {
            const parsed = JSON.parse(line) as Record<string, unknown>;
            return parsed.event === "assessment" && parsed.slotId === slotId
                ? JSON.stringify({
                      ...parsed,
                      assessmentSha256: sha256Of(record),
                  })
                : line;
        });
        writeFileSync(ledgerPath, `${rewritten.join("\n")}\n`, "utf8");
    }

    it("refuses an unprepared root before reading evidence", () => {
        // Arrange
        const root = tempDirectory("otc-cov-report-unprepared-");
        try {
            // Act
            const result = analyseCampaign(root, join(root, "out"));

            // Assert
            assert.equal(result.ok, false);
            assert.match(
                result.ok ? "" : result.problems.join("; "),
                /manifest\.json is missing/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses a prepared campaign that was never frozen", async () => {
        // Arrange
        const dir = tempDirectory("otc-cov-report-unfrozen-");
        try {
            cpSync(SKILLS_FIXTURE, dir, { recursive: true });
            const root = join(dir, "root");
            const prepared = prepareCampaign(join(dir, "campaign.json"), root);
            assert.equal(prepared.ok, true);

            // Act
            const result = analyseCampaign(root, join(root, "out"));

            // Assert
            assert.equal(result.ok, false);
            assert.match(
                result.ok ? "" : result.problems.join("; "),
                /frozen/i,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a started slot with no checked assessment", () => {
        // Arrange
        const root = closedRoot();
        try {
            rmSync(join(root, "evidence", "assessments", "s1.json"));

            // Act
            const result = analyseCampaign(root, join(root, "reports", "r"));

            // Assert
            assert.equal(result.ok, false);
            assert.match(
                result.ok ? "" : result.problems.join("; "),
                /no checked assessment: s1/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("labels usage unverified for a historical capture", () => {
        // Arrange
        const root = closedRoot();
        try {
            makeLegacy(root, "s1");
            writeFileSync(
                join(root, "evidence", "trials", "s1", "meta.json"),
                "{}",
                "utf8",
            );

            // Act
            const result = analyseCampaign(
                root,
                join(root, "reports", "r"),
                () => "2026-12-01T00:00:00.000Z",
            );

            // Assert
            assert.equal(
                result.ok,
                true,
                result.ok ? "" : result.problems.join("; "),
            );
            if (!result.ok) return;
            const slot = result.report.slots.find(
                (entry) => entry.slotId === "s1",
            );
            assert.match(
                slot?.usageProblems.join("; ") ?? "",
                /no bound usage identity/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("treats unreadable metadata as a historical capture", () => {
        // Arrange
        const root = closedRoot();
        try {
            makeLegacy(root, "s1");
            writeFileSync(
                join(root, "evidence", "trials", "s1", "meta.json"),
                "{not json",
                "utf8",
            );

            // Act
            const result = analyseCampaign(
                root,
                join(root, "reports", "r"),
                () => "2026-12-01T00:00:00.000Z",
            );

            // Assert
            assert.equal(
                result.ok,
                true,
                result.ok ? "" : result.problems.join("; "),
            );
            if (!result.ok) return;
            const slot = result.report.slots.find(
                (entry) => entry.slotId === "s1",
            );
            assert.match(
                slot?.usageProblems.join("; ") ?? "",
                /no bound usage identity/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("treats an unreadable usage sidecar as unknown", () => {
        // Arrange
        const root = closedRoot();
        try {
            makeLegacy(root, "s1");
            writeFileSync(
                join(root, "evidence", "trials", "s1", "meta.json"),
                "{}",
                "utf8",
            );
            writeFileSync(
                join(root, "evidence", "trials", "s1", "usage.json"),
                "{not json",
                "utf8",
            );

            // Act
            const result = analyseCampaign(
                root,
                join(root, "reports", "r"),
                () => "2026-12-01T00:00:00.000Z",
            );

            // Assert
            assert.equal(
                result.ok,
                true,
                result.ok ? "" : result.problems.join("; "),
            );
            if (!result.ok) return;
            const slot = result.report.slots.find(
                (entry) => entry.slotId === "s1",
            );
            assert.equal(slot?.usage, null);
            assert.match(result.markdown, /s1: unknown \(no accepted/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("renders unknown usage fields and an unreported flag", () => {
        // Arrange
        const root = closedRoot();
        try {
            makeLegacy(root, "s1");
            writeFileSync(
                join(root, "evidence", "trials", "s1", "meta.json"),
                "{}",
                "utf8",
            );
            writeFileSync(
                join(root, "evidence", "trials", "s1", "usage.json"),
                "{}",
                "utf8",
            );

            // Act
            const result = analyseCampaign(
                root,
                join(root, "reports", "r"),
                () => "2026-12-01T00:00:00.000Z",
            );

            // Assert
            assert.equal(
                result.ok,
                true,
                result.ok ? "" : result.problems.join("; "),
            );
            if (!result.ok) return;
            assert.match(
                result.markdown,
                /s1: input unknown, output unknown, cache read unknown, reported false/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
