import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    cpSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readlinkSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
    judgeStateOf,
    type AssessmentFacts,
    type JudgeFacts,
} from "../../src/campaign/eligibility.ts";
import {
    changedInventoryPaths,
    containedRealPath,
    fileSha256,
    inventory,
    inventoryDifferences,
    inventoryEntryDifferences,
    stageTree,
} from "../../src/campaign/inventory.ts";
import {
    admissionLockStatus,
    withAdmission,
} from "../../src/campaign/admission.ts";
import { closeCampaign } from "../../src/campaign/close.ts";
import { slotTrialExists, statusOf } from "../../src/campaign/status.ts";
import { appendLedgerEvent } from "../../src/campaign/ledger.ts";
import { claimBudget } from "../../src/campaign/budget.ts";
import {
    prepareCampaign,
    type PreparedManifest,
} from "../../src/campaign/prepare.ts";
import { freezeCampaign } from "../../src/campaign/freeze.ts";
import { runCampaign } from "../../src/campaign/run.ts";
import { assessCampaign } from "../../src/campaign/assess.ts";
import { judgeCampaign } from "../../src/campaign/judge.ts";
import {
    assertCommandIntent,
    defaultOptions,
    main,
    parseArgs,
} from "../../src/cli/otc.ts";
import type { CommandResult } from "../../src/adapters/process.ts";
import type { ContainerPlan } from "../../src/adapters/podman/container.ts";
import {
    docsCallEvent,
    textEvent,
    validJudgement,
    writeJournal,
} from "../support/docs-trial.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const DOCS = join(HERE, "..", "fixtures", "docs-campaign");
const SKILLS = join(HERE, "..", "fixtures", "skill-basic");
const IMAGE_ID = `sha256:${"c".repeat(64)}`;
const AT = (): string => "2026-01-01T00:00:00.000Z";

/** A temporary directory. */
function workDir(prefix: string): string {
    return mkdtempSync(join(tmpdir(), prefix));
}

/** A fake image resolver that never reaches Podman. */
const fakeImage = async (
    _command: string,
    args: readonly string[],
): Promise<CommandResult> => ({
    status: 0,
    signal: null,
    stdout: args.includes("inspect") ? `${IMAGE_ID}\n` : "opencode v2.2.6\n",
    stderr: "",
    timedOut: false,
    error: null,
});

/** Copy a fixture and prepare it without freezing. */
function preparedFixture(source: string): {
    dir: string;
    root: string;
    manifest: PreparedManifest;
} {
    const dir = workDir("otc-cover-prepared-");
    cpSync(source, dir, { recursive: true });
    const root = join(dir, "root");
    const prepared = prepareCampaign(join(dir, "campaign.json"), root);
    if (!prepared.ok) throw new Error(prepared.problems.join("; "));
    return { dir, root, manifest: prepared.manifest };
}

/** Copy a fixture, prepare it and freeze it with a fake image. */
async function frozenFixture(
    source: string,
    options: {
        patch?: (campaignDir: string) => void;
        afterPrepare?: (root: string) => void;
    } = {},
): Promise<{ dir: string; root: string }> {
    const dir = workDir("otc-cover-frozen-");
    cpSync(source, dir, { recursive: true });
    options.patch?.(dir);
    const root = join(dir, "root");
    const prepared = prepareCampaign(join(dir, "campaign.json"), root);
    if (!prepared.ok) throw new Error(prepared.problems.join("; "));
    options.afterPrepare?.(root);
    const frozen = await freezeCampaign(
        root,
        fakeImage as typeof import("../../src/adapters/process.ts").runCommand,
        AT,
    );
    if (!frozen.ok) throw new Error(frozen.problems.join("; "));
    return { dir, root };
}

/** Rewrite the prepared manifest with a recovery declaration no parser accepts. */
function setUnreadableRecovery(root: string): void {
    const path = join(root, "prepare", "manifest.json");
    const manifest = JSON.parse(readFileSync(path, "utf8")) as PreparedManifest;
    (manifest.campaign.assessment as { recovery?: unknown }).recovery = {
        version: 99,
    };
    writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
}

/** Add a stop-on-first-failure version 2 policy to a fixture campaign. */
function setStopPolicy(campaignDir: string): void {
    const path = join(campaignDir, "campaign.json");
    const campaign = JSON.parse(readFileSync(path, "utf8")) as Record<
        string,
        unknown
    >;
    campaign.stopOnFirstFailure = true;
    campaign.stopPolicy = { version: 2 };
    writeFileSync(path, `${JSON.stringify(campaign, null, 2)}\n`);
}

/** One trial container that records a valid docs operation for useful-write. */
function trialContainer() {
    return async (plan: ContainerPlan): Promise<CommandResult> => {
        if (plan.argv[0] === "node") {
            return {
                status: 0,
                signal: null,
                stdout: "",
                stderr: "",
                timedOut: false,
                error: null,
            };
        }
        const slot = plan.labels?.["otc.slot"] ?? "";
        if (slot === "useful-write") {
            writeJournal(plan, "ses_cover");
            const workspace = plan.mounts.find(
                (entry) => entry.target === "/workspace",
            );
            if (workspace === undefined) throw new Error("no workspace mount");
            mkdirSync(join(workspace.source, "docs", "notes"), {
                recursive: true,
            });
            writeFileSync(
                join(workspace.source, "docs", "notes", "otel.md"),
                "# OpenTelemetry note\n\nName spans after the operation.\n",
                "utf8",
            );
        }
        return {
            status: 0,
            signal: null,
            stdout: `${slot === "useful-write" ? `${docsCallEvent("ses_cover")}\n` : ""}${textEvent("Done.", "ses_cover")}\n`,
            stderr: "",
            timedOut: false,
            error: null,
        };
    };
}

/** One judge container that always returns the documented verdict. */
function judgeContainer() {
    return async (plan: ContainerPlan): Promise<CommandResult> => {
        const slot = plan.labels?.["otc.slot"] ?? "";
        return {
            status: 0,
            signal: null,
            stdout: `${textEvent(validJudgement(slot))}\n`,
            stderr: "",
            timedOut: false,
            error: null,
        };
    };
}

/** A frozen docs root whose trials have all been assessed. */
async function assessedDocs(): Promise<{ dir: string; root: string }> {
    const made = await frozenFixture(DOCS);
    const ran = await runCampaign(
        made.root,
        {},
        { runContainer: trialContainer(), now: AT },
    );
    if (!ran.ok) throw new Error(ran.problems.join("; "));
    const assessed = assessCampaign(made.root, { now: AT });
    if (!assessed.ok) throw new Error(assessed.problems.join("; "));
    return made;
}

/** A frozen docs root whose slots all carry a checked judgement. */
async function judgedDocs(): Promise<{ dir: string; root: string }> {
    const made = await assessedDocs();
    const judged = await judgeCampaign(
        made.root,
        {},
        { runContainer: judgeContainer(), now: AT },
    );
    if (!judged.ok) throw new Error(judged.problems.join("; "));
    return made;
}

/** Run one CLI invocation in-process while capturing both streams. */
async function invoke(argv: readonly string[]): Promise<{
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

/** The facts for one eligibility decision, with explicit overrides. */
function judgeFacts(
    manifest: PreparedManifest,
    slotId: string,
    overrides: Partial<JudgeFacts> = {},
): JudgeFacts {
    const slot = manifest.campaign.schedule.slots.find(
        (entry) => entry.slotId === slotId,
    );
    if (slot === undefined) throw new Error(`no slot ${slotId}`);
    return {
        manifest,
        slot,
        trialRecorded: true,
        assessment: undefined,
        selectionPresent: false,
        selection: { ok: false, problems: [] },
        attempts: [],
        ...overrides,
    };
}

describe("shared judge eligibility facts", () => {
    it("refuses an assessment whose checked state is not valid", () => {
        // Arrange
        const fixture = preparedFixture(DOCS);
        const assessment: AssessmentFacts = {
            state: "corrupt",
            record: { validity: "valid", outcome: "pass" },
        };

        try {
            // Act
            const decided = judgeStateOf(
                judgeFacts(fixture.manifest, "useful-write", { assessment }),
            );

            // Assert
            assert.equal(decided.code, "assessment-untrustworthy");
            assert.equal(decided.dispatchable, false);
        } finally {
            rmSync(fixture.dir, { recursive: true, force: true });
        }
    });

    it("refuses a valid state with no readable assessment record", () => {
        // Arrange
        const fixture = preparedFixture(DOCS);
        const assessment: AssessmentFacts = { state: "valid", record: null };

        try {
            // Act
            const decided = judgeStateOf(
                judgeFacts(fixture.manifest, "useful-write", { assessment }),
            );

            // Assert
            assert.equal(decided.code, "assessment-untrustworthy");
            assert.match(decided.reason, /untrustworthy/);
        } finally {
            rmSync(fixture.dir, { recursive: true, force: true });
        }
    });

    it("refuses an unknown deterministic outcome rather than judging it", () => {
        // Arrange
        const fixture = preparedFixture(DOCS);
        const assessment: AssessmentFacts = {
            state: "valid",
            record: { validity: "valid", outcome: "unknown" },
        };

        try {
            // Act
            const decided = judgeStateOf(
                judgeFacts(fixture.manifest, "useful-write", { assessment }),
            );

            // Assert
            assert.equal(decided.code, "assessment-unknown");
            assert.equal(decided.satisfied, true);
        } finally {
            rmSync(fixture.dir, { recursive: true, force: true });
        }
    });

    it("does not judge a slot when the campaign declares no judge", () => {
        // Arrange
        const fixture = preparedFixture(DOCS);
        delete fixture.manifest.campaign.assessment.judge;

        try {
            // Act
            const decided = judgeStateOf(
                judgeFacts(fixture.manifest, "useful-write"),
            );

            // Assert
            assert.equal(decided.code, "not-declared");
            assert.equal(decided.dispatchable, false);
        } finally {
            rmSync(fixture.dir, { recursive: true, force: true });
        }
    });

    it("does not judge a skill-trigger case even when a judge is declared", () => {
        // Arrange
        const fixture = preparedFixture(SKILLS);
        fixture.manifest.campaign.assessment.judge = {
            model: "scripted/judge",
        };

        try {
            // Act
            const decided = judgeStateOf(judgeFacts(fixture.manifest, "s1"));

            // Assert
            assert.equal(decided.code, "not-docs");
            assert.match(decided.reason, /only docs tasks are judged/);
        } finally {
            rmSync(fixture.dir, { recursive: true, force: true });
        }
    });
});

describe("inventory containment refusals", () => {
    it("refuses a candidate path that does not exist", () => {
        // Arrange
        const root = workDir("otc-cover-contain-");

        try {
            // Act
            const contained = containedRealPath(root, join(root, "absent.md"));

            // Assert
            assert.equal(contained.ok, false);
            assert.match(
                contained.ok ? "" : contained.problem,
                /does not exist/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses when the allowed root cannot be resolved", () => {
        // Arrange
        const dir = workDir("otc-cover-contain-");
        const candidate = join(dir, "present.md");
        writeFileSync(candidate, "present\n");

        try {
            // Act
            const contained = containedRealPath(
                join(dir, "absent-root"),
                candidate,
            );

            // Assert
            assert.equal(contained.ok, false);
            assert.match(contained.ok ? "" : contained.problem, /ENOENT/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a resolved path outside the allowed root", () => {
        // Arrange
        const root = workDir("otc-cover-contain-");
        const external = workDir("otc-cover-external-");
        const outside = join(external, "secret.md");
        writeFileSync(outside, "secret\n");

        try {
            // Act
            const contained = containedRealPath(root, outside);

            // Assert
            assert.equal(contained.ok, false);
            assert.match(
                contained.ok ? "" : contained.problem,
                /resolves outside/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
            rmSync(external, { recursive: true, force: true });
        }
    });

    it("hashes only regular files", () => {
        // Arrange
        const root = workDir("otc-cover-hash-");

        try {
            // Act & Assert
            assert.throws(() => fileSha256(root), /is not a regular file/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses an inventory root that does not exist", () => {
        // Arrange
        const root = workDir("otc-cover-inventory-");

        try {
            // Act
            const observed = inventory(join(root, "absent"));

            // Assert
            assert.equal(observed.ok, false);
            assert.match(observed.ok ? "" : observed.problem, /does not exist/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});

describe("inventory symlink refusals", () => {
    it("refuses a link whose real target leaves the root", () => {
        // Arrange
        const root = workDir("otc-cover-link-");
        const external = workDir("otc-cover-link-ext-");
        writeFileSync(join(external, "secret.md"), "secret\n");
        mkdirSync(join(root, "sub"));
        symlinkSync(join(external, "secret.md"), join(root, "sub", "outer"));
        symlinkSync("sub/outer", join(root, "inside-link"));

        try {
            // Act
            const observed = inventory(root);

            // Assert
            assert.equal(observed.ok, false);
            assert.match(
                observed.ok ? "" : observed.problem,
                /resolves outside/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
            rmSync(external, { recursive: true, force: true });
        }
    });

    it("reports an unreadable regular file instead of hashing it", () => {
        // Arrange
        const root = workDir("otc-cover-unreadable-");
        writeFileSync(join(root, "locked.md"), "locked\n", { mode: 0o000 });

        try {
            // Act
            const observed = inventory(root);

            // Assert
            assert.equal(observed.ok, false);
            assert.match(
                observed.ok ? "" : observed.problem,
                /EACCES|permission denied/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("reports an unreadable symlink target instead of hashing it", () => {
        // Arrange
        const root = workDir("otc-cover-link-unreadable-");
        writeFileSync(join(root, "target.md"), "locked\n", { mode: 0o000 });
        symlinkSync("target.md", join(root, "link.md"));

        try {
            // Act
            const observed = inventory(root);

            // Assert
            assert.equal(observed.ok, false);
            assert.match(
                observed.ok ? "" : observed.problem,
                /EACCES|permission denied/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});

describe("inventory comparisons across versions", () => {
    it("treats a legacy entry without a kind or link as a file", () => {
        // Arrange
        const expected = { path: "notes.md", sha256: "abc" };
        const observed = { path: "notes.md", sha256: "abc" };

        // Act
        const differences = inventoryEntryDifferences(
            "notes.md",
            expected,
            observed,
        );

        // Assert
        assert.deepEqual(differences, []);
    });

    it("treats a legacy entry with a link as a symlink", () => {
        // Arrange
        const expected = { path: "link.md", sha256: "abc" };
        const observed = { path: "link.md", sha256: "abc", link: "notes.md" };

        // Act
        const differences = inventoryEntryDifferences(
            "link.md",
            expected,
            observed,
        );

        // Assert
        assert.deepEqual(differences, [
            "changed kind link.md (file -> symlink)",
            "retargeted link link.md ((none) -> notes.md)",
        ]);
    });

    it("reports an execute bit gained where the frozen entry recorded it off", () => {
        // Arrange
        const expected = {
            path: "run.sh",
            sha256: "abc",
            kind: "file" as const,
            executable: false,
        };
        const observed = {
            path: "run.sh",
            sha256: "abc",
            kind: "file" as const,
            executable: true,
        };

        // Act
        const differences = inventoryEntryDifferences(
            "run.sh",
            expected,
            observed,
        );

        // Assert
        assert.deepEqual(differences, [
            "changed executable bit run.sh (off -> on)",
        ]);
    });

    it("reports a directory missing before any comparison", () => {
        // Arrange
        const root = workDir("otc-cover-missing-");

        try {
            // Act
            const differences = inventoryDifferences(join(root, "absent"), []);

            // Assert
            assert.deepEqual(differences, ["directory is missing"]);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("reports an unsafe observed tree instead of a comparison", () => {
        // Arrange
        const root = workDir("otc-cover-unsafe-");
        const external = workDir("otc-cover-unsafe-ext-");
        writeFileSync(join(external, "secret.md"), "secret\n");
        symlinkSync(join(external, "secret.md"), join(root, "out.md"));

        try {
            // Act
            const differences = inventoryDifferences(root, []);

            // Assert
            assert.equal(differences.length, 1);
            assert.match(differences[0] ?? "", /symlink escapes/);
        } finally {
            rmSync(root, { recursive: true, force: true });
            rmSync(external, { recursive: true, force: true });
        }
    });

    it("reports a path removed since the earlier inventory", () => {
        // Arrange
        const before = [{ path: "gone.md", sha256: "abc" }];

        // Act
        const changed = changedInventoryPaths(before, []);

        // Assert
        assert.deepEqual(changed, ["gone.md"]);
    });
});

describe("inventory staging boundaries", () => {
    it("stages a contained symlink and keeps its relative target", () => {
        // Arrange
        const source = workDir("otc-cover-stage-");
        const destination = join(workDir("otc-cover-stage-dest-"), "staged");
        writeFileSync(join(source, "notes.md"), "notes\n");
        symlinkSync("notes.md", join(source, "link.md"));

        try {
            // Act
            const staged = stageTree(source, destination);

            // Assert
            assert.equal(staged.ok, true, staged.ok ? "" : staged.problem);
            assert.equal(
                readlinkSync(join(destination, "link.md")),
                "notes.md",
            );
        } finally {
            rmSync(source, { recursive: true, force: true });
            rmSync(dirname(destination), { recursive: true, force: true });
        }
    });

    it("stages every member of a directory in sorted order", () => {
        // Arrange
        const source = workDir("otc-cover-stage-dir-");
        const destination = join(
            workDir("otc-cover-stage-dir-dest-"),
            "staged",
        );
        mkdirSync(join(source, "docs"));
        writeFileSync(join(source, "docs", "b.md"), "b\n");
        writeFileSync(join(source, "docs", "a.md"), "a\n");

        try {
            // Act
            const staged = stageTree(source, destination);

            // Assert
            assert.equal(staged.ok, true, staged.ok ? "" : staged.problem);
            assert.equal(
                readFileSync(join(destination, "docs", "a.md"), "utf8"),
                "a\n",
            );
            assert.equal(
                readFileSync(join(destination, "docs", "b.md"), "utf8"),
                "b\n",
            );
        } finally {
            rmSync(source, { recursive: true, force: true });
            rmSync(dirname(destination), { recursive: true, force: true });
        }
    });

    it("refuses to stage a symlink that escapes the source", () => {
        // Arrange
        const source = workDir("otc-cover-stage-escape-");
        const external = workDir("otc-cover-stage-ext-");
        const destination = join(workDir("otc-cover-stage-escape-dest-"), "s");
        writeFileSync(join(external, "secret.md"), "secret\n");
        symlinkSync(join(external, "secret.md"), join(source, "out.md"));

        try {
            // Act
            const staged = stageTree(source, destination);

            // Assert
            assert.equal(staged.ok, false);
            assert.match(staged.ok ? "" : staged.problem, /symlink escapes/);
        } finally {
            rmSync(source, { recursive: true, force: true });
            rmSync(external, { recursive: true, force: true });
            rmSync(dirname(destination), { recursive: true, force: true });
        }
    });

    it("propagates a nested symlink refusal from a staged subdirectory", () => {
        // Arrange
        const source = workDir("otc-cover-stage-nested-");
        const external = workDir("otc-cover-stage-nested-ext-");
        const destination = join(workDir("otc-cover-stage-nested-dest-"), "s");
        writeFileSync(join(external, "secret.md"), "secret\n");
        mkdirSync(join(source, "docs"));
        symlinkSync(
            join(external, "secret.md"),
            join(source, "docs", "out.md"),
        );

        try {
            // Act
            const staged = stageTree(source, destination);

            // Assert
            assert.equal(staged.ok, false);
            assert.match(staged.ok ? "" : staged.problem, /symlink escapes/);
        } finally {
            rmSync(source, { recursive: true, force: true });
            rmSync(external, { recursive: true, force: true });
            rmSync(dirname(destination), { recursive: true, force: true });
        }
    });

    // Why use process-spawn here: spawnSync only creates the FIFO fixture with
    // the host mkfifo; the subject is stageTree refusing it.
    it("refuses to stage a non-regular file", () => {
        // Arrange
        const source = workDir("otc-cover-stage-fifo-");
        const destination = join(workDir("otc-cover-stage-fifo-dest-"), "s");
        assert.equal(spawnSync("mkfifo", [join(source, "pipe")]).status, 0);

        try {
            // Act
            const staged = stageTree(source, destination, ["pipe"]);

            // Assert
            assert.equal(staged.ok, false);
            assert.match(staged.ok ? "" : staged.problem, /not a regular file/);
        } finally {
            rmSync(source, { recursive: true, force: true });
            rmSync(dirname(destination), { recursive: true, force: true });
        }
    });

    it("refuses an include that does not exist in the source", () => {
        // Arrange
        const source = workDir("otc-cover-stage-missing-");
        const destination = join(workDir("otc-cover-stage-missing-dest-"), "s");

        try {
            // Act
            const staged = stageTree(source, destination, ["absent.md"]);

            // Assert
            assert.equal(staged.ok, false);
            assert.match(staged.ok ? "" : staged.problem, /does not exist/);
        } finally {
            rmSync(source, { recursive: true, force: true });
            rmSync(dirname(destination), { recursive: true, force: true });
        }
    });

    it("refuses to stage from a source that does not exist", () => {
        // Arrange
        const dir = workDir("otc-cover-stage-source-");

        try {
            // Act
            const staged = stageTree(join(dir, "absent"), join(dir, "staged"));

            // Assert
            assert.equal(staged.ok, false);
            assert.match(staged.ok ? "" : staged.problem, /does not exist/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a destination that already exists", () => {
        // Arrange
        const source = workDir("otc-cover-stage-existing-");
        const dir = workDir("otc-cover-stage-existing-dest-");
        const destination = join(dir, "staged");
        mkdirSync(destination);
        writeFileSync(join(source, "a.md"), "a\n");

        try {
            // Act
            const staged = stageTree(source, destination);

            // Assert
            assert.equal(staged.ok, false);
            assert.match(staged.ok ? "" : staged.problem, /already exists/);
        } finally {
            rmSync(source, { recursive: true, force: true });
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe("admission lock ownership", () => {
    it("reports a lock record without a numeric pid as unowned", () => {
        // Arrange
        const root = workDir("otc-cover-lock-");
        mkdirSync(join(root, "evidence"), { recursive: true });
        writeFileSync(
            join(root, "evidence", "ADMISSION.lock"),
            `${JSON.stringify({ token: "cover" })}\n`,
        );

        try {
            // Act
            const status = admissionLockStatus(root);

            // Assert
            assert.equal(status.held, true);
            assert.equal(status.pid, null);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("tolerates a release that can no longer read its own lock", () => {
        // Arrange
        const root = workDir("otc-cover-lock-release-");
        const lock = join(root, "evidence", "ADMISSION.lock");

        try {
            // Act
            const entered = withAdmission(root, () => {
                rmSync(lock);
                mkdirSync(lock);
                return "done";
            });

            // Assert
            assert.equal(entered.ok, true);
            assert.equal(entered.ok ? entered.value : null, "done");
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});

describe("closure refusal boundaries", () => {
    it("refuses closure for a root with no readable campaign", () => {
        // Arrange
        const root = workDir("otc-cover-close-missing-");

        try {
            // Act
            const closed = closeCampaign(root, AT);

            // Assert
            assert.equal(closed.ok, false);
            assert.match(
                closed.ok ? "" : closed.problems.join("; "),
                /does not exist|manifest/i,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses closure for a prepared campaign with no freeze receipt", () => {
        // Arrange
        const fixture = preparedFixture(SKILLS);

        try {
            // Act
            const closed = closeCampaign(fixture.root, AT);

            // Assert
            assert.equal(closed.ok, false);
            assert.match(
                closed.ok ? "" : closed.problems.join("; "),
                /freeze/i,
            );
        } finally {
            rmSync(fixture.dir, { recursive: true, force: true });
        }
    });

    it("refuses closure while another owner holds the admission lock", async () => {
        // Arrange
        const made = await frozenFixture(SKILLS);
        mkdirSync(join(made.root, "evidence"), { recursive: true });
        writeFileSync(
            join(made.root, "evidence", "ADMISSION.lock"),
            `${JSON.stringify({ pid: 999_999, token: "other" })}\n`,
        );

        try {
            // Act
            const closed = closeCampaign(made.root, AT);

            // Assert
            assert.equal(closed.ok, false);
            assert.match(
                closed.ok ? "" : closed.problems.join("; "),
                /admission lock/,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("reports a malformed ledger instead of closing", async () => {
        // Arrange
        const made = await frozenFixture(SKILLS);
        mkdirSync(join(made.root, "evidence"), { recursive: true });
        writeFileSync(
            join(made.root, "evidence", "ATTEMPTS.jsonl"),
            "this is not json\n",
        );

        try {
            // Act
            const closed = closeCampaign(made.root, AT);

            // Assert
            assert.equal(closed.ok, false);
            assert.match(
                closed.ok ? "" : closed.problems.join("; "),
                /not JSON/,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("names an unsettled claim that has no stamp", async () => {
        // Arrange
        const made = await frozenFixture(SKILLS);
        const claim = claimBudget(join(made.root, "evidence"), "trial", 1, {
            at: AT(),
        });
        assert.equal(claim.ok, true);

        try {
            // Act
            const closed = closeCampaign(made.root, AT);

            // Assert
            assert.equal(closed.ok, false);
            assert.match(
                closed.ok ? "" : closed.problems.join("; "),
                /trial claim 1 is reserved/,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("treats a trial start with no slot id as unresolved", async () => {
        // Arrange
        const made = await frozenFixture(SKILLS);
        appendLedgerEvent(
            made.root,
            { event: "trial-start", campaignId: "skill-basic-local" },
            AT(),
        );

        try {
            // Act
            const closed = closeCampaign(made.root, AT);

            // Assert
            assert.equal(closed.ok, false);
            assert.match(
                closed.ok ? "" : closed.problems.join("; "),
                /unresolved trial launch/,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("ignores a trial end that names no slot when collecting ended slots", async () => {
        // Arrange
        const made = await frozenFixture(SKILLS);
        appendLedgerEvent(
            made.root,
            { event: "trial-end", campaignId: "skill-basic-local" },
            AT(),
        );

        try {
            // Act
            const closed = closeCampaign(made.root, AT);

            // Assert
            assert.equal(
                closed.ok,
                true,
                closed.ok ? "" : closed.problems.join("; "),
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses closure when the recovery policy cannot be read", async () => {
        // Arrange
        const made = await frozenFixture(SKILLS, {
            afterPrepare: setUnreadableRecovery,
        });

        try {
            // Act
            const closed = closeCampaign(made.root, AT);

            // Assert
            assert.equal(closed.ok, false);
            assert.match(
                closed.ok ? "" : closed.problems.join("; "),
                /version|recovery/i,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });
});

describe("status observation boundaries", () => {
    it("reports a prepared campaign as prepared with a freeze action", () => {
        // Arrange
        const fixture = preparedFixture(DOCS);

        try {
            // Act
            const status = statusOf(fixture.root);

            // Assert
            assert.equal(status.state, "prepared");
            assert.equal(status.imageId, null);
            assert.equal(status.frozenAt, null);
            assert.equal(
                status.nextActions.some((action) =>
                    action.command.includes("otc freeze"),
                ),
                true,
            );
        } finally {
            rmSync(fixture.dir, { recursive: true, force: true });
        }
    });

    it("reports a held admission lock with its owner pid", () => {
        // Arrange
        const fixture = preparedFixture(DOCS);
        mkdirSync(join(fixture.root, "evidence"), { recursive: true });
        writeFileSync(
            join(fixture.root, "evidence", "ADMISSION.lock"),
            `${JSON.stringify({ pid: 4242, token: "cover" })}\n`,
        );

        try {
            // Act
            const status = statusOf(fixture.root);

            // Assert
            assert.equal(
                status.problems.some((problem) =>
                    problem.includes("by pid 4242"),
                ),
                true,
            );
        } finally {
            rmSync(fixture.dir, { recursive: true, force: true });
        }
    });

    it("reports an invalid recovery declaration as a policy problem", () => {
        // Arrange
        const fixture = preparedFixture(DOCS);
        setUnreadableRecovery(fixture.root);

        try {
            // Act
            const status = statusOf(fixture.root);

            // Assert
            assert.equal(
                status.problems.some((problem) => /recovery/i.test(problem)),
                true,
            );
        } finally {
            rmSync(fixture.dir, { recursive: true, force: true });
        }
    });

    it("reports a malformed ledger as blocked without actions", () => {
        // Arrange
        const fixture = preparedFixture(DOCS);
        mkdirSync(join(fixture.root, "evidence"), { recursive: true });
        writeFileSync(
            join(fixture.root, "evidence", "ATTEMPTS.jsonl"),
            "not json\n",
        );

        try {
            // Act
            const status = statusOf(fixture.root);

            // Assert
            assert.equal(status.state, "blocked");
            assert.deepEqual(status.nextActions, []);
        } finally {
            rmSync(fixture.dir, { recursive: true, force: true });
        }
    });

    it("ignores a trial end without a slot id in its completion counts", () => {
        // Arrange
        const fixture = preparedFixture(DOCS);
        appendLedgerEvent(
            fixture.root,
            { event: "trial-end", campaignId: "docs-unit" },
            AT(),
        );

        try {
            // Act
            const status = statusOf(fixture.root);

            // Assert
            assert.equal(status.counts.completed, 0);
        } finally {
            rmSync(fixture.dir, { recursive: true, force: true });
        }
    });

    it("reports an absent trial directory for a slot", () => {
        // Arrange
        const fixture = preparedFixture(DOCS);

        try {
            // Act
            const present = slotTrialExists(fixture.root, "useful-write");

            // Assert
            assert.equal(present, false);
        } finally {
            rmSync(fixture.dir, { recursive: true, force: true });
        }
    });

    it("reports a present trial directory for a slot", () => {
        // Arrange
        const fixture = preparedFixture(DOCS);
        mkdirSync(join(fixture.root, "evidence", "trials", "useful-write"), {
            recursive: true,
        });

        try {
            // Act
            const present = slotTrialExists(fixture.root, "useful-write");

            // Assert
            assert.equal(present, true);
        } finally {
            rmSync(fixture.dir, { recursive: true, force: true });
        }
    });
});

describe("CLI parser intent", () => {
    it("accepts --help for a command with documented flags", () => {
        // Act
        const options = parseArgs(["validate", "--help"]);

        // Assert
        assert.equal(options.command, "validate");
        assert.equal(options.help, true);
    });

    it("refuses an explicit slot flag that selected no slots", () => {
        // Arrange
        const options = defaultOptions({ campaign: null, root: null });
        options.command = "run";
        options.provided.push("--slot");

        // Act & Assert
        assert.throws(
            () => assertCommandIntent(options),
            /at least one non-empty slot id/,
        );
    });

    it("rethrows a parser failure that is not a usage error", async () => {
        // Act & Assert
        await assert.rejects(
            main(["run", "--slot", 7] as unknown as string[]),
            TypeError,
        );
    });
});

describe("CLI command refusals", () => {
    // Why use ambient-environment here: the public entry point reads its only
    // defaults from $OTC_CAMPAIGN; the test removes and restores them.
    it("refuses validate without a campaign", async () => {
        // Arrange
        const campaign = process.env.OTC_CAMPAIGN;
        delete process.env.OTC_CAMPAIGN;

        try {
            // Act
            const result = await invoke(["validate"]);

            // Assert
            assert.equal(result.code, 2);
            assert.match(result.err, /--campaign .* is required/);
        } finally {
            if (campaign !== undefined) process.env.OTC_CAMPAIGN = campaign;
        }
    });

    // Why use ambient-environment here: the public entry point reads its only
    // defaults from $OTC_ROOT; the test removes and restores them.
    it("refuses status without a root", async () => {
        // Arrange
        const root = process.env.OTC_ROOT;
        delete process.env.OTC_ROOT;

        try {
            // Act
            const result = await invoke(["status"]);

            // Assert
            assert.equal(result.code, 2);
            assert.match(result.err, /--root .* is required/);
        } finally {
            if (root !== undefined) process.env.OTC_ROOT = root;
        }
    });

    it("prints the human-readable validate summary", async () => {
        // Arrange
        const fixture = preparedFixture(DOCS);

        try {
            // Act
            const result = await invoke([
                "validate",
                "--campaign",
                join(fixture.dir, "campaign.json"),
            ]);

            // Assert
            assert.equal(result.code, 0, result.err);
            assert.match(result.out, /valid: docs-unit \/ docs-unit/);
        } finally {
            rmSync(fixture.dir, { recursive: true, force: true });
        }
    });

    it("refuses prepare for an unreadable campaign", async () => {
        // Arrange
        const dir = workDir("otc-cover-prepare-");

        try {
            // Act
            const result = await invoke([
                "prepare",
                "--campaign",
                join(dir, "absent.json"),
                "--root",
                join(dir, "root"),
            ]);

            // Assert
            assert.equal(result.code, 2);
            assert.match(result.err, /otc: /);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses freeze for a root that was never prepared", async () => {
        // Arrange
        const dir = workDir("otc-cover-freeze-");

        try {
            // Act
            const result = await invoke([
                "freeze",
                "--root",
                join(dir, "absent"),
            ]);

            // Assert
            assert.equal(result.code, 1);
            assert.match(result.err, /otc: /);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe("CLI run reporting", () => {
    it("prints a machine-readable dry-run preview", async () => {
        // Arrange
        const made = await frozenFixture(SKILLS);

        try {
            // Act
            const result = await invoke([
                "run",
                "--root",
                made.root,
                "--dry-run",
                "--json",
            ]);

            // Assert
            assert.equal(result.code, 0, result.err);
            const summary = JSON.parse(result.out) as { ran: string[] };
            assert.deepEqual(summary.ran, ["s1", "s2", "s3"]);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("prints a refused live run and its problems", async () => {
        // Arrange
        const made = await frozenFixture(SKILLS);
        mkdirSync(join(made.root, "evidence", "trials", "s1"), {
            recursive: true,
        });

        try {
            // Act
            const result = await invoke([
                "run",
                "--root",
                made.root,
                "--slot",
                "s1",
            ]);

            // Assert
            assert.equal(result.code, 1);
            assert.match(
                result.err,
                /trial directory without a matching ledger start/,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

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

    it("prints a refused dry-run preview entry", async () => {
        // Arrange
        const made = await frozenFixture(SKILLS);
        mkdirSync(join(made.root, "evidence", "trials", "s1"), {
            recursive: true,
        });

        try {
            // Act
            const result = await invoke([
                "run",
                "--root",
                made.root,
                "--slot",
                "s1",
                "--dry-run",
            ]);

            // Assert
            assert.equal(result.code, 1);
            assert.match(result.out, /refused s1: not admissible/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });
});

describe("CLI status reporting", () => {
    it("prints human status with problems and next actions", async () => {
        // Arrange
        const fixture = preparedFixture(DOCS);

        try {
            // Act
            const result = await invoke(["status", "--root", fixture.root]);

            // Assert
            assert.equal(result.code, 0, result.err);
            assert.match(result.out, /problems: /);
            assert.match(result.out, /next: otc freeze/);
        } finally {
            rmSync(fixture.dir, { recursive: true, force: true });
        }
    });

    it("prints human status without a problems line when clean", async () => {
        // Arrange
        const made = await frozenFixture(DOCS);

        try {
            // Act
            const result = await invoke(["status", "--root", made.root]);

            // Assert
            assert.equal(result.code, 0, result.err);
            assert.doesNotMatch(result.out, /problems: /);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("reports a blocked human status with exit 1", async () => {
        // Arrange
        const dir = workDir("otc-cover-status-blocked-");

        try {
            // Act
            const result = await invoke([
                "status",
                "--root",
                join(dir, "absent"),
            ]);

            // Assert
            assert.equal(result.code, 1);
            assert.match(result.out, /campaign unknown \(blocked\)/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe("CLI judge reporting", () => {
    it("prints a would-judge preview for a selected pending slot", async () => {
        // Arrange
        const made = await assessedDocs();

        try {
            // Act
            const result = await invoke([
                "judge",
                "--root",
                made.root,
                "--slot",
                "useful-write",
                "--dry-run",
            ]);

            // Assert
            assert.equal(result.code, 0, result.err);
            assert.match(result.out, /would judge useful-write/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("prints every already-judged slot as skipped", async () => {
        // Arrange
        const made = await judgedDocs();

        try {
            // Act
            const result = await invoke(["judge", "--root", made.root]);

            // Assert
            assert.equal(result.code, 0, result.err);
            assert.match(result.out, /already judged useful-write/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("prints a machine-readable judge summary", async () => {
        // Arrange
        const made = await judgedDocs();

        try {
            // Act
            const result = await invoke([
                "judge",
                "--root",
                made.root,
                "--json",
            ]);

            // Assert
            assert.equal(result.code, 0, result.err);
            const summary = JSON.parse(result.out) as { skipped: string[] };
            assert.equal(summary.skipped.length, 3);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });
});

describe("CLI assessment and reporting", () => {
    it("prints a machine-readable assessment summary", async () => {
        // Arrange
        const made = await frozenFixture(DOCS);

        try {
            // Act
            const result = await invoke([
                "assess",
                "--root",
                made.root,
                "--json",
            ]);

            // Assert
            assert.equal(result.code, 0, result.err);
            const summary = JSON.parse(result.out) as {
                summary: { assessed: number; unrun: number };
            };
            assert.equal(summary.summary.assessed, 0);
            assert.equal(summary.summary.unrun, 0);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("restricts a human assessment to the selected slot", async () => {
        // Arrange
        const made = await frozenFixture(DOCS);

        try {
            // Act
            const result = await invoke([
                "assess",
                "--root",
                made.root,
                "--slot",
                "useful-write",
            ]);

            // Assert
            assert.equal(result.code, 0, result.err);
            assert.match(
                result.out,
                /slot useful-write has not run; no assessment written/,
            );
            assert.doesNotMatch(result.out, /slot restraint has not run/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    // Why use ambient-clock here: the CLI assess handler constructs its clock
    // internally; the test freezes Date and restores it in a finally block.
    it("prints the slot a stop policy stopped after", async () => {
        // Arrange
        const made = await frozenFixture(SKILLS, { patch: setStopPolicy });
        const ran = await runCampaign(
            made.root,
            {},
            {
                runContainer: async () => ({
                    status: 0,
                    signal: null,
                    stdout: `${textEvent("No activation.")}\n`,
                    stderr: "",
                    timedOut: false,
                    error: null,
                }),
                now: AT,
            },
        );
        assert.equal(ran.ok, true, ran.problems.join("; "));
        mock.timers.enable({ apis: ["Date"], now: Date.parse(AT()) });

        try {
            // Act
            const result = await invoke(["assess", "--root", made.root]);

            // Assert
            assert.equal(result.code, 0, result.err);
            assert.match(result.out, /stopped after s1 by policy/);
        } finally {
            mock.timers.reset();
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("prints assessment problems and exits 1 on delivery drift", async () => {
        // Arrange
        const made = await frozenFixture(SKILLS);
        writeFileSync(
            join(
                made.root,
                "prepare",
                "subjects",
                "skill-only",
                "skills",
                "otel-helper",
                "SKILL.md",
            ),
            "changed after freezing\n",
        );

        try {
            // Act
            const result = await invoke(["assess", "--root", made.root]);

            // Assert
            assert.equal(result.code, 1);
            assert.match(result.err, /delivery check failed/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses close for a prepared root without a freeze receipt", async () => {
        // Arrange
        const fixture = preparedFixture(DOCS);

        try {
            // Act
            const result = await invoke(["close", "--root", fixture.root]);

            // Assert
            assert.equal(result.code, 1);
            assert.match(result.err, /freeze/i);
        } finally {
            rmSync(fixture.dir, { recursive: true, force: true });
        }
    });

    it("refuses analysis before closure", async () => {
        // Arrange
        const made = await frozenFixture(DOCS);
        const out = join(made.dir, "early-report");

        try {
            // Act
            const result = await invoke([
                "analyse",
                "--root",
                made.root,
                "--out",
                out,
            ]);

            // Assert
            assert.equal(result.code, 1);
            assert.match(result.err, /close it/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    // Why use process-spawn here: the direct-entry block only runs when the
    // module is the process entry point, which cannot be reached by import.
    it("runs the CLI when it is the process entry point", () => {
        // Act
        const result = spawnSync(
            process.execPath,
            [join(HERE, "..", "..", "src", "cli", "otc.ts"), "--version"],
            { encoding: "utf8" },
        );

        // Assert
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout.trim(), /^\d+\.\d+\.\d+$/);
    });
});
