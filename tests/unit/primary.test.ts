import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { prepareCampaign } from "../../src/campaign/prepare.ts";
import {
    CONTAINER_CHECKER,
    CONTAINER_CHECKER_LIVE,
    CONTAINER_CHECKER_PRISTINE,
    executePrimaryCheck,
    primaryCheckPlan,
    readPrimaryCheck,
} from "../../src/campaign/primary.ts";
import { freezeCampaign, deliveryCheck } from "../../src/campaign/freeze.ts";
import { runCampaign } from "../../src/campaign/run.ts";
import { assessDocsTrial } from "../../src/evaluators/docs/assess.ts";
import { runCommand, type CommandResult } from "../../src/adapters/command.ts";
import type { ContainerPlan } from "../../src/adapters/podman/container.ts";
import { EVALUATOR_VERSION } from "../../src/contracts/version.ts";
import { toolIdentity } from "../../src/evidence/tool-identity.ts";
import type { DocsTaskCase } from "../../src/contracts/types.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(HERE, "..", "fixtures", "docs-campaign");
const IMAGE_ID = `sha256:${"b".repeat(64)}`;

/** A fake process adapter that resolves image identity and CLI version. */
const fakeImage = async (
    command: string,
    args: readonly string[],
): Promise<CommandResult> => {
    assert.equal(command, "podman");
    if (args.includes("inspect")) {
        return {
            status: 0,
            signal: null,
            stdout: `${IMAGE_ID}\n`,
            stderr: "",
            timedOut: false,
            error: null,
        };
    }
    return {
        status: 0,
        signal: null,
        stdout: "opencode v2.2.6\n",
        stderr: "",
        timedOut: false,
        error: null,
    };
};

/** One completed text event. */
function textEvent(text: string): string {
    return JSON.stringify({
        type: "text",
        sessionID: "ses_test",
        messageID: "msg_text",
        part: { type: "text", text },
    });
}

/** Copy the fixture campaign into a disposable directory. */
function fixtureCampaign(): { dir: string; campaignPath: string } {
    const dir = mkdtempSync(join(tmpdir(), "otc-primary-"));
    cpSync(FIXTURE, dir, { recursive: true });
    return { dir, campaignPath: join(dir, "campaign.json") };
}

/** A fake container that answers trials and primary checks. */
function fakeContainer(
    options: {
        primaryStatus?: number;
        primaryTimedOut?: boolean;
        onTrial?: (plan: ContainerPlan) => void;
    } = {},
) {
    return async (plan: ContainerPlan): Promise<CommandResult> => {
        if (plan.argv[0] === "node") {
            const failing = plan.argv[1]?.includes("fail.mjs") === true;
            return {
                status: options.primaryStatus ?? (failing ? 3 : 0),
                signal: null,
                stdout: "checker stdout\n",
                stderr: failing ? "checker failed\n" : "",
                timedOut: options.primaryTimedOut ?? false,
                error: null,
            };
        }
        options.onTrial?.(plan);
        return {
            status: 0,
            signal: null,
            stdout: `${textEvent("Renamed the variable.")}\n`,
            stderr: "",
            timedOut: false,
            error: null,
        };
    };
}

/** Build a verified-journal trial directory for direct assessment. */
function assessedTrial(primary: Record<string, unknown> | null): string {
    const directory = mkdtempSync(join(tmpdir(), "otc-primary-assess-"));
    mkdirSync(join(directory, "journal"), { recursive: true });
    mkdirSync(join(directory, "workspace", "docs"), { recursive: true });
    writeFileSync(
        join(directory, "events.jsonl"),
        `${JSON.stringify({
            type: "text",
            sessionID: "ses_1",
            messageID: "msg_1",
            part: { type: "text", text: "Renamed." },
        })}\n`,
        "utf8",
    );
    writeFileSync(join(directory, "tools.jsonl"), "", "utf8");
    writeFileSync(
        join(directory, "journal", "docs-operations.jsonl"),
        "",
        "utf8",
    );
    writeFileSync(join(directory, "journal-key.txt"), "key", "utf8");
    writeFileSync(
        join(directory, "meta.json"),
        `${JSON.stringify({ captureValid: true, captureProblems: [], exit: 0, timedOut: false })}\n`,
        "utf8",
    );
    if (primary !== null) {
        writeFileSync(
            join(directory, "primary-check.json"),
            `${JSON.stringify(primary)}\n`,
            "utf8",
        );
    }
    return directory;
}

/** The docs case used by direct assessment. */
function primaryCase(): DocsTaskCase {
    return {
        caseId: "primary-failure",
        kind: "docs-task",
        prompt: "Rename one variable.",
        lakeRoot: "docs",
        expectedDocs: { kind: "none" },
        criterion: { minVerifiedCalls: 0 },
        primaryCheck: {
            id: "fixture",
            directory: "checkers",
            script: "fail.mjs",
        },
    };
}

/** Assess one prepared directory. */
function assess(directory: string) {
    return assessDocsTrial({
        campaignId: "c",
        slotId: "s",
        caseId: "primary-failure",
        armId: "a",
        repetitionId: "r0",
        testCase: primaryCase(),
        trialDir: directory,
        workspace: join(directory, "workspace"),
        prepared: new Map(),
        attemptId: "deterministic-s",
        assessedAt: "2026-11-15T00:00:00.000Z",
    });
}

describe("product primary check", () => {
    let dir = "";
    let root = "";
    let preparedChecks = "";

    before(async () => {
        const fixture = fixtureCampaign();
        dir = fixture.dir;
        root = join(dir, "root");
        preparedChecks = join(root, "prepare", "primary-checks");
        const prepared = prepareCampaign(fixture.campaignPath, root);
        assert.equal(
            prepared.ok,
            true,
            prepared.ok ? "" : prepared.problems.join("; "),
        );
        const frozen = await freezeCampaign(
            root,
            fakeImage as typeof runCommand,
        );
        assert.equal(
            frozen.ok,
            true,
            frozen.ok ? "" : frozen.problems.join("; "),
        );
    });

    after(() => {
        rmSync(dir, { recursive: true, force: true });
    });

    it("stages the checker outside the trial workspace", () => {
        // Arrange
        const checker = join(preparedChecks, "useful-write", "pass.mjs");

        // Act
        const inWorkspace = existsSync(
            join(root, "prepare", "workspaces", "useful-write", "checkers"),
        );

        // Assert
        assert.equal(existsSync(checker), true);
        assert.equal(inWorkspace, false);
    });

    it("freezes the staged checker payload identity", () => {
        // Arrange
        const manifest = JSON.parse(
            readFileSync(join(root, "prepare", "manifest.json"), "utf8"),
        ) as {
            primaryChecksSha256?: string;
            tool?: {
                name?: string;
                version?: string;
                evaluatorVersion?: number;
            };
        };

        // Act
        const problems = deliveryCheck(root);

        // Assert
        assert.match(manifest.primaryChecksSha256 ?? "", /^[0-9a-f]{64}$/);
        assert.equal(
            manifest.tool?.name,
            "@markstanden/opencode-test-container",
        );
        assert.equal(manifest.tool?.version, toolIdentity().version);
        assert.equal(manifest.tool?.evaluatorVersion, EVALUATOR_VERSION);
        assert.deepEqual(problems, []);
    });

    it("refuses delivery when the staged checker changes", () => {
        // Arrange
        const path = join(preparedChecks, "useful-write", "pass.mjs");
        const original = readFileSync(path, "utf8");
        writeFileSync(path, `${original}\n// changed\n`, "utf8");

        // Act
        const problems = deliveryCheck(root);

        // Assert
        assert.equal(
            problems.some((problem) =>
                /primary-checks\/useful-write: changed pass\.mjs/.test(problem),
            ),
            true,
            problems.join("; "),
        );
        writeFileSync(path, original, "utf8");
    });

    it("refuses dispatch when the executing tool differs from the freeze", async () => {
        // Arrange
        const fixture = fixtureCampaign();
        const localRoot = join(fixture.dir, "root");
        const prepared = prepareCampaign(fixture.campaignPath, localRoot);
        assert.equal(prepared.ok, true);
        const frozen = await freezeCampaign(
            localRoot,
            fakeImage as typeof runCommand,
        );
        assert.equal(frozen.ok, true);
        const current = toolIdentity();

        // Act
        const [delivery, summary] = [
            deliveryCheck(localRoot, {
                ...current,
                version: "99.0.0",
            }),
            await runCampaign(
                localRoot,
                { slotIds: ["primary-failure"] },
                {
                    runContainer: fakeContainer(),
                    tool: { ...current, version: "99.0.0" },
                },
            ),
        ];

        // Assert
        assert.equal(
            delivery.some((problem) => /version/.test(problem)),
            true,
            delivery.join("; "),
        );
        assert.equal(summary.ok, false);
        assert.equal(
            summary.problems.some((problem) => /tool/.test(problem)),
            true,
            summary.problems.join("; "),
        );
        assert.equal(
            existsSync(
                join(localRoot, "evidence", "trials", "primary-failure"),
            ),
            false,
        );
        rmSync(fixture.dir, { recursive: true, force: true });
    });

    it("refuses dispatch when the executing artifact differs under one version", async () => {
        // Arrange
        const fixture = fixtureCampaign();
        const localRoot = join(fixture.dir, "root");
        const prepared = prepareCampaign(fixture.campaignPath, localRoot);
        assert.equal(prepared.ok, true);
        const frozen = await freezeCampaign(
            localRoot,
            fakeImage as typeof runCommand,
        );
        assert.equal(frozen.ok, true);
        const current = toolIdentity();

        // Act
        const summary = await runCampaign(
            localRoot,
            { slotIds: ["primary-failure"] },
            {
                runContainer: fakeContainer(),
                tool: { ...current, artifactSha256: "0".repeat(64) },
            },
        );

        // Assert
        assert.equal(summary.ok, false);
        assert.equal(
            summary.problems.some((problem) => /artifact/.test(problem)),
            true,
            summary.problems.join("; "),
        );
        assert.equal(
            existsSync(
                join(localRoot, "evidence", "trials", "primary-failure"),
            ),
            false,
        );
        rmSync(fixture.dir, { recursive: true, force: true });
    });

    it("runs the checker in a separate no-network container with read-only evidence", async () => {
        // Arrange
        const plans: ContainerPlan[] = [];
        const execute = fakeContainer({
            onTrial: () => undefined,
        });

        // Act
        const summary = await runCampaign(
            root,
            { slotIds: ["primary-failure"] },
            {
                runContainer: async (plan) => {
                    plans.push(plan);
                    return execute(plan);
                },
            },
        );

        // Assert
        assert.equal(summary.ok, true, summary.problems.join("; "));
        const check = plans.find((plan) => plan.argv[0] === "node");
        assert.notEqual(check, undefined);
        const checker = check as ContainerPlan;
        assert.equal(checker.network, "none");
        assert.equal(checker.workdir, "/tmp");
        assert.deepEqual(
            checker.mounts.map((mount) => [mount.target, mount.readOnly]),
            [
                ["/live", true],
                ["/pristine", true],
                ["/checker", true],
            ],
        );
        assert.deepEqual(checker.argv.slice(0, 2), [
            "node",
            "/checker/fail.mjs",
        ]);
        const record = JSON.parse(
            readFileSync(
                join(
                    root,
                    "evidence",
                    "trials",
                    "primary-failure",
                    "primary-check.json",
                ),
                "utf8",
            ),
        ) as { status: string; id: string };
        assert.equal(record.status, "fail");
        assert.equal(record.id, "fail");
    });

    it("treats a checker failure as a failed criterion, not a pass", (t) => {
        // Arrange
        const directory = assessedTrial({
            schemaVersion: 1,
            id: "fixture",
            status: "fail",
            exit: 3,
        });
        t.after(() => rmSync(directory, { recursive: true, force: true }));

        // Act
        const result = assess(directory);

        // Assert
        assert.equal(result.validity, "valid");
        assert.equal(result.outcome, "fail");
        assert.equal(result.primary?.status, "fail");
        assert.equal(
            result.reasons.some((reason) =>
                /primary check fixture failed/.test(reason),
            ),
            true,
        );
    });

    it("treats a checker timeout as unknown, never pass or fail", (t) => {
        // Arrange
        const directory = assessedTrial({
            schemaVersion: 1,
            id: "fixture",
            status: "timeout",
            exit: null,
            reason: "timed out",
        });
        t.after(() => rmSync(directory, { recursive: true, force: true }));

        // Act
        const result = assess(directory);

        // Assert
        assert.equal(result.validity, "unknown");
        assert.equal(result.outcome, "unknown");
        assert.equal(result.primary?.status, "timeout");
    });

    it("treats a missing checker result as invalid evidence", (t) => {
        // Arrange
        const directory = assessedTrial(null);
        t.after(() => rmSync(directory, { recursive: true, force: true }));

        // Act
        const result = assess(directory);

        // Assert
        assert.equal(result.validity, "invalid");
        assert.equal(result.outcome, "unknown");
        assert.equal(
            result.reasons.some((reason) =>
                /has no recorded result/.test(reason),
            ),
            true,
        );
    });
});

describe("primary-check boundary", () => {
    /** Prepare a docs fixture root and return its manifest. */
    function preparedRoot() {
        const fixture = fixtureCampaign();
        const root = join(fixture.dir, "root");
        const prepared = prepareCampaign(fixture.campaignPath, root);
        if (!prepared.ok) assert.fail(prepared.problems.join("; "));
        return { dir: fixture.dir, root, manifest: prepared.manifest };
    }

    it("skips the check when the case declares no primary check", async () => {
        // Arrange
        const { dir, root, manifest } = preparedRoot();
        const testCase = manifest.suite.cases.find(
            (entry) => entry.caseId === "restraint",
        );
        const prepared = manifest.cases.find(
            (entry) => entry.caseId === "restraint",
        );
        assert.equal(testCase?.kind, "docs-task");
        assert.notEqual(prepared, undefined);
        if (testCase?.kind !== "docs-task" || prepared === undefined) return;
        const trialDir = mkdtempSync(join(tmpdir(), "otc-primary-skip-"));

        try {
            // Act
            const outcome = await executePrimaryCheck({
                root,
                testCase,
                prepared,
                trialDir,
                workspace: join(root, "prepare", "workspaces", "restraint"),
                imageId: IMAGE_ID,
                run: async () => {
                    throw new Error("the checker must not run");
                },
            });

            // Assert
            assert.deepEqual(outcome, {
                ok: true,
                record: null,
                problem: null,
            });
            assert.equal(
                existsSync(join(trialDir, "primary-check.json")),
                false,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
            rmSync(trialDir, { recursive: true, force: true });
        }
    });

    it("records a missing staged checker as an execution error", async () => {
        // Arrange
        const { dir, root, manifest } = preparedRoot();
        const testCase = manifest.suite.cases.find(
            (entry) => entry.caseId === "useful-write",
        );
        const prepared = manifest.cases.find(
            (entry) => entry.caseId === "useful-write",
        );
        assert.equal(testCase?.kind, "docs-task");
        assert.notEqual(prepared?.primaryCheck, undefined);
        if (
            testCase?.kind !== "docs-task" ||
            prepared?.primaryCheck === undefined
        ) {
            return;
        }
        rmSync(
            join(
                root,
                "prepare",
                prepared.primaryCheck.directory,
                prepared.primaryCheck.script,
            ),
            { force: true },
        );
        const trialDir = mkdtempSync(join(tmpdir(), "otc-primary-missing-"));

        try {
            // Act
            const outcome = await executePrimaryCheck({
                root,
                testCase,
                prepared,
                trialDir,
                workspace: join(root, "prepare", "workspaces", "useful-write"),
                imageId: IMAGE_ID,
                run: async () => {
                    throw new Error("the checker must not run");
                },
            });

            // Assert
            assert.equal(outcome.ok, false);
            assert.equal(outcome.record?.status, "error");
            assert.match(
                outcome.record?.reason ?? "",
                /primary checker pass\.mjs is missing from the staged payload/,
            );
            assert.equal(readPrimaryCheck(trialDir)?.status, "error");
        } finally {
            rmSync(dir, { recursive: true, force: true });
            rmSync(trialDir, { recursive: true, force: true });
        }
    });

    it("classifies a timeout as unknown, never a task verdict", async () => {
        // Arrange
        const { dir, root, manifest } = preparedRoot();
        const testCase = manifest.suite.cases.find(
            (entry) => entry.caseId === "primary-failure",
        );
        const prepared = manifest.cases.find(
            (entry) => entry.caseId === "primary-failure",
        );
        assert.equal(testCase?.kind, "docs-task");
        assert.notEqual(prepared, undefined);
        if (testCase?.kind !== "docs-task" || prepared === undefined) return;
        const trialDir = mkdtempSync(join(tmpdir(), "otc-primary-timeout-"));

        try {
            // Act
            const outcome = await executePrimaryCheck({
                root,
                testCase,
                prepared,
                trialDir,
                workspace: join(
                    root,
                    "prepare",
                    "workspaces",
                    "primary-failure",
                ),
                imageId: IMAGE_ID,
                run: async () => ({
                    status: null,
                    signal: "SIGTERM",
                    stdout: "",
                    stderr: "",
                    timedOut: true,
                    error: null,
                }),
            });

            // Assert
            assert.equal(outcome.ok, false);
            assert.equal(outcome.record?.status, "timeout");
            assert.match(outcome.problem ?? "", /primary check fail timeout/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
            rmSync(trialDir, { recursive: true, force: true });
        }
    });

    it("records a checker process error as an error, never a task verdict", async () => {
        // Arrange
        const { dir, root, manifest } = preparedRoot();
        const testCase = manifest.suite.cases.find(
            (entry) => entry.caseId === "primary-failure",
        );
        const prepared = manifest.cases.find(
            (entry) => entry.caseId === "primary-failure",
        );
        assert.equal(testCase?.kind, "docs-task");
        assert.notEqual(prepared, undefined);
        if (testCase?.kind !== "docs-task" || prepared === undefined) return;
        const trialDir = mkdtempSync(join(tmpdir(), "otc-primary-error-"));

        try {
            // Act
            const outcome = await executePrimaryCheck({
                root,
                testCase,
                prepared,
                trialDir,
                workspace: join(
                    root,
                    "prepare",
                    "workspaces",
                    "primary-failure",
                ),
                imageId: IMAGE_ID,
                run: async () => ({
                    status: null,
                    signal: null,
                    stdout: "",
                    stderr: "",
                    timedOut: false,
                    error: "podman exploded",
                }),
            });

            // Assert
            assert.equal(outcome.ok, false);
            assert.equal(outcome.record?.status, "error");
            assert.equal(outcome.record?.reason, "podman exploded");
            assert.match(outcome.problem ?? "", /primary check fail error/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
            rmSync(trialDir, { recursive: true, force: true });
        }
    });

    it("writes a 0600 checker environment and removes it afterwards", async () => {
        // Arrange
        const { dir, root, manifest } = preparedRoot();
        const testCase = manifest.suite.cases.find(
            (entry) => entry.caseId === "useful-write",
        );
        const prepared = manifest.cases.find(
            (entry) => entry.caseId === "useful-write",
        );
        assert.equal(testCase?.kind, "docs-task");
        assert.notEqual(prepared, undefined);
        if (testCase?.kind !== "docs-task" || prepared === undefined) return;
        const trialDir = mkdtempSync(join(tmpdir(), "otc-primary-env-"));
        let observed:
            | { path: string; mode: number; names: readonly string[] }
            | undefined;

        try {
            // Act
            await executePrimaryCheck({
                root,
                testCase,
                prepared,
                trialDir,
                workspace: join(root, "prepare", "workspaces", "useful-write"),
                imageId: IMAGE_ID,
                run: async (plan) => {
                    if (plan.envFile === null) {
                        throw new Error("checker env file was not planned");
                    }
                    observed = {
                        path: plan.envFile,
                        mode: statSync(plan.envFile).mode & 0o777,
                        names: plan.envNames,
                    };
                    return {
                        status: 0,
                        signal: null,
                        stdout: "",
                        stderr: "",
                        timedOut: false,
                        error: null,
                    };
                },
            });

            // Assert
            assert.equal(observed?.mode, 0o600);
            assert.deepEqual(observed?.names, [
                "HOME",
                "XDG_DATA_HOME",
                "XDG_CACHE_HOME",
            ]);
            assert.equal(existsSync(observed?.path ?? ""), false);
        } finally {
            rmSync(dir, { recursive: true, force: true });
            rmSync(trialDir, { recursive: true, force: true });
        }
    });

    it("records owner name, labels and cancellation on the checker plan", () => {
        // Arrange
        const controller = new AbortController();

        // Act
        const plan = primaryCheckPlan({
            imageId: IMAGE_ID,
            checkerDir: "/checker-src",
            script: "pass.mjs",
            workspace: "/live-src",
            pristine: "/pristine-src",
            envFile: "/env/checker.env",
            timeoutMs: 1234,
            name: "otc-owned",
            labels: { "otc.slot": "s1" },
            signal: controller.signal,
        });

        // Assert
        assert.equal(plan.name, "otc-owned");
        assert.deepEqual(plan.labels, { "otc.slot": "s1" });
        assert.equal(plan.signal, controller.signal);
        assert.equal(plan.network, "none");
        assert.deepEqual(
            plan.mounts.map((mount) => [mount.target, mount.readOnly]),
            [
                [CONTAINER_CHECKER_LIVE, true],
                [CONTAINER_CHECKER_PRISTINE, true],
                [CONTAINER_CHECKER, true],
            ],
        );
    });

    // Why not use property here: each row is a distinct stored-record shape, and only the last is readable; a generator cannot express "anything else is refused".
    for (const [name, contents, expected] of [
        ["an absent record", null, null],
        ["invalid JSON", "{broken", null],
        ["a JSON null", "null", null],
        [
            "a stored object",
            JSON.stringify({ status: "pass" }),
            { status: "pass" },
        ],
    ] as const) {
        it(`reads ${name} without trusting its shape`, () => {
            // Arrange
            const trialDir = mkdtempSync(join(tmpdir(), "otc-primary-read-"));
            if (contents !== null) {
                writeFileSync(
                    join(trialDir, "primary-check.json"),
                    contents,
                    "utf8",
                );
            }

            try {
                // Act
                const record = readPrimaryCheck(trialDir);

                // Assert
                assert.deepEqual(record, expected);
            } finally {
                rmSync(trialDir, { recursive: true, force: true });
            }
        });
    }
});
