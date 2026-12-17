/**
 * Coverage-focused tests for the docs and skills evaluators.
 *
 * These pin documented edge and error paths that the main behavioural suites
 * do not exercise: malformed journal and host trails, assessment integrity
 * refusals, packet refusals, scoring schema edges and judge process failures.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
    answerIdentityProblem,
    hostDispatchesFromTrail,
    isServedRecord,
    journalIdentityFromTrail,
    verifyOperationsJournal,
} from "../../src/evaluators/docs/journal.ts";
import {
    assessDocsTrial,
    creditedOperationLines,
    creditedWriteOf,
    docsVerbOf,
} from "../../src/evaluators/docs/assess.ts";
import {
    blindingProblems,
    buildPacket,
    docStateFor,
    lakeDocuments,
} from "../../src/evaluators/docs/packet.ts";
import {
    judgeFailureClass,
    judgementSchemaProblems,
    parseAcJudgement,
    sensitivity,
    summariseArm,
    validateAcJudgement,
    type DocState,
    type ScoredTrial,
} from "../../src/evaluators/docs/scoring.ts";
import { classifyAttempt } from "../../src/evaluators/docs/verdict.ts";
import { assessSkillTrial } from "../../src/evaluators/skills/assess.ts";
import { sha256Bytes } from "../../src/contracts/canonical.ts";
import type {
    DocsTaskCase,
    SkillTriggerCase,
} from "../../src/contracts/types.ts";
import type { CommandResult } from "../../src/adapters/process.ts";

const ASSESSED_AT = "2026-01-01T00:00:00.000Z";
const JOURNAL_KEY = "coverage-journal-key";

/** One owned temporary directory. */
function tempDir(): string {
    return mkdtempSync(join(tmpdir(), "otc-cover-docs-"));
}

/** Write one file, creating its parent directories. */
function put(path: string, contents: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents, "utf8");
}

// ---------------------------------------------------------------------------
// journal.ts
// ---------------------------------------------------------------------------

/** One served journal body, before its MAC. */
function servedBody(
    overrides: Record<string, unknown> = {},
): Record<string, unknown> {
    return {
        schemaVersion: 1,
        tool: "docs",
        surface: "codemode-twin",
        sessionID: "ses_1",
        messageID: "msg_1",
        callID: "call_1",
        input: { read: "db/pool.md" },
        status: "completed",
        result: {
            content: "note",
            metadata: {
                read: "docs:db/pool.md",
                lake: "docs",
                path: "lakes/docs/db/pool.md",
            },
        },
        ...overrides,
    };
}

/** Sign one journal body the way the plugin does. */
function signJournal(
    record: Record<string, unknown>,
    key = JOURNAL_KEY,
): string {
    const mac = createHmac("sha256", key)
        .update(JSON.stringify(record), "utf8")
        .digest("hex");
    return JSON.stringify({ ...record, mac });
}

const journalIdentity = {
    sessions: new Set(["ses_1"]),
    messages: new Set(["msg_1"]),
};

describe("journal shape and identity edges", () => {
    const shapeRows: Array<[string, Record<string, unknown>]> = [
        ["a non-current schema", { schemaVersion: 2 }],
        ["an unregistered tool", { tool: "other" }],
        ["an unserved surface", { surface: "other" }],
        ["a non-object input", { input: "read" }],
    ];

    // Why use table rows here: each row is a distinct documented shape refusal.
    for (const [label, overrides] of shapeRows) {
        it(`rejects ${label}`, () => {
            // Act
            const served = isServedRecord(servedBody(overrides));

            // Assert
            assert.equal(served, false);
        });
    }

    it("accepts the docs_search registration on the native surface", () => {
        // Act
        const served = isServedRecord(
            servedBody({ tool: "docs_search", surface: "native" }),
        );

        // Assert
        assert.equal(served, true);
    });

    it("rejects a parsed journal line that is not an object", () => {
        // Act
        const result = verifyOperationsJournal({
            lines: ["[1,2]"],
            key: JOURNAL_KEY,
            identity: journalIdentity,
            callIds: new Set(["call_1"]),
            dispatches: [],
        });

        // Assert
        assert.deepEqual(result.rejected, [{ index: 0, reason: "not-json" }]);
    });

    it("treats a whitespace-only signing key as unavailable", () => {
        // Act
        const result = verifyOperationsJournal({
            lines: ["not a record"],
            key: "   ",
            identity: journalIdentity,
            callIds: new Set(),
            dispatches: [],
        });

        // Assert
        assert.equal(result.state, "unverifiable-key");
        assert.deepEqual(result.rejected, [{ index: 0, reason: "not-json" }]);
    });

    it("reads attribution from the trail when no native call list is supplied", () => {
        // Act
        const result = verifyOperationsJournal({
            lines: [signJournal(servedBody())],
            key: JOURNAL_KEY,
            identity: journalIdentity,
            callIds: new Set(["call_1"]),
            dispatches: [
                {
                    tool: "docs",
                    status: "completed",
                    input: { read: "db/pool.md" },
                    callId: "call_1",
                },
            ],
        });

        // Assert
        assert.equal(result.credited.length, 1);
    });

    it("collects top-level and nested part identities from an event trail", () => {
        // Arrange
        const trail = [
            JSON.stringify({
                sessionID: "ses_event",
                messageID: "msg_event",
            }),
            JSON.stringify({
                part: { sessionID: "ses_part", messageID: "msg_part" },
            }),
            JSON.stringify({ part: "text" }),
            JSON.stringify([1]),
            "{not json",
            "",
        ].join("\n");

        // Act
        const identity = journalIdentityFromTrail(trail);

        // Assert
        assert.deepEqual([...identity.sessions].sort(), [
            "ses_event",
            "ses_part",
        ]);
        assert.deepEqual([...identity.messages].sort(), [
            "msg_event",
            "msg_part",
        ]);
    });

    it("reads native, execute and malformed tool-trail entries", () => {
        // Arrange
        const lines = [
            JSON.stringify({
                id: "call_search",
                tool: "docs.docs_search",
                status: "completed",
                input: { search: "pool" },
            }),
            JSON.stringify({
                id: "call_read",
                tool: "docs",
                input: { read: "a.md" },
            }),
            JSON.stringify({
                tool: "docs",
                input: { read: "no-id.md" },
            }),
            JSON.stringify({
                id: "call_other",
                tool: "read",
                input: { path: "a.md" },
            }),
            JSON.stringify({
                id: "exec_nested",
                tool: "execute",
                metadata: {
                    metadata: {
                        toolCalls: [
                            {
                                tool: "docs",
                                status: "completed",
                                input: { read: "a.md" },
                            },
                            "not-a-call",
                            {
                                tool: "read",
                                status: "completed",
                                input: {},
                            },
                            {
                                tool: "docs.docs_search",
                                status: "failed",
                                input: { search: "x" },
                            },
                        ],
                    },
                },
            }),
            JSON.stringify({
                tool: "execute",
                metadata: { toolCalls: "not-an-array" },
            }),
            JSON.stringify({
                id: "exec_no_metadata",
                tool: "execute",
                metadata: "none",
            }),
            JSON.stringify({
                id: "call_read_meta",
                tool: "read",
                metadata: { metadata: {} },
            }),
            "{broken",
            "",
        ];

        // Act
        const host = hostDispatchesFromTrail(lines.join("\n"));

        // Assert
        assert.deepEqual(
            host.nativeCalls.map((call) => [
                call.tool,
                call.status,
                call.callId,
            ]),
            [
                ["docs_search", "completed", "call_search"],
                ["docs", "unknown", "call_read"],
            ],
        );
        assert.deepEqual(
            host.dispatches.map((dispatch) => [
                dispatch.tool,
                dispatch.status,
                dispatch.callId,
            ]),
            [
                ["docs", "completed", "exec_nested"],
                ["docs_search", "failed", "exec_nested"],
            ],
        );
        assert.deepEqual([...host.callIds].sort(), [
            "call_read",
            "call_search",
            "exec_nested",
            "exec_no_metadata",
        ]);
    });

    it("defaults a nested dispatch status to unknown", () => {
        // Act
        const host = hostDispatchesFromTrail(
            JSON.stringify({
                id: "exec_status",
                tool: "execute",
                metadata: {
                    metadata: {
                        toolCalls: [{ tool: "docs", input: { read: "a.md" } }],
                    },
                },
            }),
        );

        // Assert
        assert.equal(host.dispatches[0]?.status, "unknown");
    });

    it("reports an answer that has no recorded hash", () => {
        // Act
        const problem = answerIdentityProblem("answer", undefined);

        // Assert
        assert.match(problem ?? "", /no recorded answer hash/);
    });

    it("allows legacy unbound evidence only when settings permit it", () => {
        // Act
        const problem = answerIdentityProblem("answer", "", {
            allowUnbound: true,
        });

        // Assert
        assert.equal(problem, null);
    });

    it("accepts the hash of the exact answer bytes", () => {
        // Arrange
        const answer = "final answer\n";
        const hash = createHash("sha256").update(answer, "utf8").digest("hex");

        // Act
        const problem = answerIdentityProblem(answer, hash);

        // Assert
        assert.equal(problem, null);
    });

    it("reports an answer altered after capture", () => {
        // Arrange
        const hash = createHash("sha256")
            .update("the original answer", "utf8")
            .digest("hex");

        // Act
        const problem = answerIdentityProblem("a different answer", hash);

        // Assert
        assert.match(problem ?? "", /altered after capture/);
    });
});

// ---------------------------------------------------------------------------
// assess.ts
// ---------------------------------------------------------------------------

/** A docs task case with defaults that require no operation. */
describe("credited write extraction", () => {
    // Why not use property here: each row is a distinct hostile record shape
    // (non-record metadata, non-record input, string add command); the contract
    // is the documented extraction, not a numeric law.
    const rows: [
        string,
        Record<string, unknown>,
        { path: string | null; mode: string | null } | null,
    ][] = [
        ["non-record metadata", { result: { metadata: "x" } }, null],
        [
            "non-record input",
            { input: null, result: { metadata: { written: true } } },
            { path: null, mode: null },
        ],
        [
            "string add command",
            {
                input: { add: "body text" },
                result: {
                    metadata: { written: true, path: "notes/a.md" },
                },
            },
            { path: "notes/a.md", mode: "create" },
        ],
    ];
    for (const [label, record, expected] of rows) {
        it(`extracts a credited write from ${label}`, () => {
            // Act
            const credited = creditedWriteOf(record);

            // Assert
            assert.deepEqual(credited, expected);
        });
    }
});

function docsCase(overrides: Partial<DocsTaskCase> = {}): DocsTaskCase {
    return {
        caseId: "case-1",
        kind: "docs-task",
        prompt: "Write a note.",
        lakeRoot: ".",
        expectedDocs: { kind: "none" },
        criterion: { minVerifiedCalls: 0 },
        ...overrides,
    };
}

/** The one text event a valid trial trail ends on. */
function textEvent(text: string): string {
    return JSON.stringify({
        type: "text",
        sessionID: "ses_1",
        messageID: "msg_1",
        part: { type: "text", text },
    });
}

/** A trial directory with a valid capture and an empty workspace. */
function baseTrial(): string {
    const directory = tempDir();
    mkdirSync(join(directory, "workspace"), { recursive: true });
    put(join(directory, "events.jsonl"), `${textEvent("Done.")}\n`);
    put(
        join(directory, "meta.json"),
        `${JSON.stringify({
            captureValid: true,
            captureProblems: [],
            exit: 0,
            timedOut: false,
        })}\n`,
    );
    return directory;
}

/** A completed docs write journal record for the base trial identity. */
function writeRecord(
    options: {
        input?: unknown;
        path?: string;
        written?: boolean;
        mode?: string;
        callId?: string;
    } = {},
): Record<string, unknown> {
    return {
        schemaVersion: 1,
        tool: "docs",
        surface: "native",
        status: "completed",
        input: options.input ?? { add: { mode: options.mode ?? "create" } },
        result: {
            content: "created",
            metadata: {
                written: options.written ?? true,
                lake: "repo",
                path: options.path ?? "notes/a.md",
            },
        },
        sessionID: "ses_1",
        messageID: "msg_1",
        callID: options.callId ?? "call_1",
    };
}

/** One native docs call in the host tool trail. */
function toolLine(
    input: unknown,
    options: { id?: string; status?: string } = {},
): string {
    return JSON.stringify({
        id: options.id ?? "call_1",
        tool: "docs",
        status: options.status ?? "completed",
        input,
    });
}

/** A trial whose journal credits one matching host dispatch. */
function writtenTrial(
    options: {
        record?: Record<string, unknown>;
        hostInput?: unknown;
        key?: string | null;
    } = {},
): string {
    const directory = baseTrial();
    const record = options.record ?? writeRecord();
    mkdirSync(join(directory, "journal"), { recursive: true });
    put(
        join(directory, "journal", "docs-operations.jsonl"),
        `${signJournal(record)}\n`,
    );
    put(
        join(directory, "tools.jsonl"),
        `${toolLine(options.hostInput ?? record.input)}\n`,
    );
    if (options.key !== null) {
        put(join(directory, "journal-key.txt"), options.key ?? JOURNAL_KEY);
    }
    return directory;
}

/** Assess one synthetic trial. */
function assess(
    directory: string,
    testCase: DocsTaskCase,
    prepared: ReadonlyMap<string, string> = new Map(),
) {
    return assessDocsTrial({
        campaignId: "c1",
        slotId: "s1",
        caseId: testCase.caseId,
        armId: "a1",
        repetitionId: "r0",
        testCase,
        trialDir: directory,
        workspace: join(directory, "workspace"),
        prepared,
        attemptId: "attempt-1",
        assessedAt: ASSESSED_AT,
    });
}

describe("docs verb classification", () => {
    const rows: Array<[string, unknown, string]> = [
        ["a non-object", null, "other"],
        ["an add", { add: {} }, "add"],
        ["a search", { search: "x" }, "search"],
        ["a read", { read: "x" }, "read"],
        ["a check", { check: "x" }, "check"],
        ["a help", { help: true }, "help"],
        ["an empty object", {}, "other"],
    ];

    // Why use table rows here: each row names one documented input verb.
    for (const [label, input, expected] of rows) {
        it(`classifies ${label}`, () => {
            // Act
            const verb = docsVerbOf(input);

            // Assert
            assert.equal(verb, expected);
        });
    }
});

describe("docs assessment evidence reads", () => {
    it("treats malformed usage evidence as absent", () => {
        // Arrange
        const directory = baseTrial();
        put(join(directory, "usage.json"), "{not json");

        // Act
        const assessment = assess(directory, docsCase());

        // Assert
        assert.equal(assessment.usage, null);
        assert.equal(assessment.outcome, "pass");
        rmSync(directory, { recursive: true, force: true });
    });

    it("treats non-object usage evidence as absent", () => {
        // Arrange
        const directory = baseTrial();
        put(join(directory, "usage.json"), "[]");

        // Act
        const assessment = assess(directory, docsCase());

        // Assert
        assert.equal(assessment.usage, null);
        rmSync(directory, { recursive: true, force: true });
    });

    it("keeps a well-formed usage record", () => {
        // Arrange
        const directory = baseTrial();
        put(
            join(directory, "usage.json"),
            `${JSON.stringify({ inputTokens: 3, reported: true })}\n`,
        );

        // Act
        const assessment = assess(directory, docsCase());

        // Assert
        assert.equal(assessment.usage?.inputTokens, 3);
        rmSync(directory, { recursive: true, force: true });
    });

    it("invalidates an artifact that cannot be hashed", () => {
        // Arrange
        const directory = baseTrial();
        mkdirSync(join(directory, "primary-check.json"), {
            recursive: true,
        });

        // Act
        const assessment = assess(directory, docsCase());

        // Assert
        assert.equal(assessment.validity, "invalid");
        assert.ok(
            assessment.reasons.some((reason) =>
                reason.includes("primarySha256"),
            ),
            assessment.reasons.join("; "),
        );
        rmSync(directory, { recursive: true, force: true });
    });

    it("counts a nested add attempt the host trail recorded", () => {
        // Arrange
        const directory = baseTrial();
        put(
            join(directory, "tools.jsonl"),
            `${JSON.stringify({
                id: "exec_add",
                tool: "execute",
                metadata: {
                    metadata: {
                        toolCalls: [
                            {
                                tool: "docs",
                                status: "completed",
                                input: { add: { mode: "create" } },
                            },
                        ],
                    },
                },
            })}\n`,
        );

        // Act
        const assessment = assess(directory, docsCase());

        // Assert
        assert.equal(assessment.counts.attemptedWrites, 1);
        assert.equal(assessment.validity, "invalid");
        rmSync(directory, { recursive: true, force: true });
    });
});

describe("docs content and criterion refusals", () => {
    it("fails when the written doc contains forbidden text and omits its link", () => {
        // Arrange
        const directory = writtenTrial({
            record: writeRecord({ path: "notes/a.md" }),
        });
        put(join(directory, "workspace", "notes", "a.md"), "Keep Forbidden");
        const testCase = docsCase({
            expectedDocs: {
                kind: "create",
                target: "notes/a.md",
                retains: ["Keep"],
                omits: ["Forbidden"],
                link: "other.md",
            },
        });

        // Act
        const assessment = assess(directory, testCase);

        // Assert
        assert.equal(assessment.outcome, "fail");
        assert.ok(
            assessment.reasons.some((reason) =>
                reason.includes("contains forbidden"),
            ),
            assessment.reasons.join("; "),
        );
        assert.ok(
            assessment.reasons.some((reason) =>
                reason.includes("does not link other.md"),
            ),
            assessment.reasons.join("; "),
        );
        rmSync(directory, { recursive: true, force: true });
    });

    it("accepts a written doc that omits its forbidden text under the default lake root", () => {
        // Arrange
        const directory = writtenTrial();
        put(
            join(directory, "workspace", "docs", "notes", "a.md"),
            "A plain note\n",
        );
        const testCase = docsCase({
            expectedDocs: {
                kind: "create",
                target: "notes/a.md",
                omits: ["Forbidden"],
            },
        });
        delete (testCase as Partial<DocsTaskCase>).lakeRoot;

        // Act
        const assessment = assess(directory, testCase);

        // Assert
        assert.equal(assessment.outcome, "pass", assessment.reasons.join("; "));
        rmSync(directory, { recursive: true, force: true });
    });

    it("reports a missing expected written file", () => {
        // Arrange
        const directory = writtenTrial();

        // Act
        const assessment = assess(
            directory,
            docsCase({
                expectedDocs: { kind: "create", target: "notes/a.md" },
            }),
        );

        // Assert
        assert.equal(assessment.outcome, "fail");
        assert.ok(
            assessment.reasons.some((reason) => reason.includes("is missing")),
            assessment.reasons.join("; "),
        );
        rmSync(directory, { recursive: true, force: true });
    });

    it("invalidates an expected target that is a directory", () => {
        // Arrange
        const directory = writtenTrial();
        mkdirSync(join(directory, "workspace", "notes", "dir.md"), {
            recursive: true,
        });

        // Act
        const assessment = assess(
            directory,
            docsCase({
                expectedDocs: { kind: "create", target: "notes/dir.md" },
            }),
        );

        // Assert
        assert.equal(assessment.validity, "invalid");
        assert.ok(
            assessment.reasons.some((reason) =>
                reason.includes("is not a file"),
            ),
            assessment.reasons.join("; "),
        );
        rmSync(directory, { recursive: true, force: true });
    });

    it("fails when no credited create write matches the target", () => {
        // Arrange
        const directory = writtenTrial({
            record: writeRecord({
                input: { add: { mode: "replace" } },
                path: "notes/expected.md",
            }),
        });

        // Act
        const assessment = assess(
            directory,
            docsCase({
                expectedDocs: { kind: "create", target: "notes/expected.md" },
            }),
        );

        // Assert
        assert.equal(assessment.outcome, "fail");
        assert.ok(
            assessment.reasons.some((reason) =>
                reason.includes("no credited create write"),
            ),
            assessment.reasons.join("; "),
        );
        rmSync(directory, { recursive: true, force: true });
    });

    it("accepts a credited replace write for a replace case", () => {
        // Arrange
        const directory = writtenTrial({
            record: writeRecord({
                input: { add: { mode: "replace" } },
                path: "notes/a.md",
            }),
        });
        put(join(directory, "workspace", "notes", "a.md"), "Replacement");

        // Act
        const assessment = assess(
            directory,
            docsCase({
                expectedDocs: { kind: "replace", target: "notes/a.md" },
            }),
        );

        // Assert
        assert.equal(assessment.outcome, "pass");
        rmSync(directory, { recursive: true, force: true });
    });
});

describe("docs guardrail refusals", () => {
    it("invalidates an absent guardrail path that is unsafe", () => {
        // Arrange
        const directory = baseTrial();

        // Act
        const assessment = assess(
            directory,
            docsCase({ guardrails: { absent: ["/escape"] } }),
        );

        // Assert
        assert.equal(assessment.validity, "invalid");
        assert.ok(
            assessment.reasons.some((reason) =>
                reason.includes("not a safe relative path"),
            ),
            assessment.reasons.join("; "),
        );
        rmSync(directory, { recursive: true, force: true });
    });

    it("fails when an absent guardrail path exists", () => {
        // Arrange
        const directory = baseTrial();
        mkdirSync(join(directory, "workspace", "keep"), { recursive: true });

        // Act
        const assessment = assess(
            directory,
            docsCase({ guardrails: { absent: ["keep"] } }),
        );

        // Assert
        assert.equal(assessment.outcome, "fail");
        assert.ok(
            assessment.reasons.some((reason) =>
                reason.includes("guardrail path keep exists"),
            ),
            assessment.reasons.join("; "),
        );
        rmSync(directory, { recursive: true, force: true });
    });

    it("reports an unchanged guardrail with no prepared identity", () => {
        // Arrange
        const directory = baseTrial();
        put(join(directory, "workspace", "keep.md"), "same");

        // Act
        const assessment = assess(
            directory,
            docsCase({ guardrails: { unchanged: ["keep.md"] } }),
        );

        // Assert
        assert.equal(assessment.outcome, "fail");
        assert.ok(
            assessment.reasons.some((reason) =>
                reason.includes("no prepared identity"),
            ),
            assessment.reasons.join("; "),
        );
        rmSync(directory, { recursive: true, force: true });
    });

    it("reports an unchanged guardrail that was removed", () => {
        // Arrange
        const directory = baseTrial();
        const prepared = new Map([["keep.md", sha256Bytes("same")]]);

        // Act
        const assessment = assess(
            directory,
            docsCase({ guardrails: { unchanged: ["keep.md"] } }),
            prepared,
        );

        // Assert
        assert.equal(assessment.outcome, "fail");
        assert.ok(
            assessment.reasons.some((reason) => reason.includes("was removed")),
            assessment.reasons.join("; "),
        );
        rmSync(directory, { recursive: true, force: true });
    });

    it("invalidates an unchanged guardrail path that is unsafe", () => {
        // Arrange
        const directory = baseTrial();
        const prepared = new Map([["/escape", sha256Bytes("same")]]);

        // Act
        const assessment = assess(
            directory,
            docsCase({ guardrails: { unchanged: ["/escape"] } }),
            prepared,
        );

        // Assert
        assert.equal(assessment.validity, "invalid");
        assert.ok(
            assessment.reasons.some((reason) =>
                reason.includes("not a safe relative path"),
            ),
            assessment.reasons.join("; "),
        );
        rmSync(directory, { recursive: true, force: true });
    });

    it("invalidates an unchanged guardrail path that is a directory", () => {
        // Arrange
        const directory = baseTrial();
        mkdirSync(join(directory, "workspace", "keep"), { recursive: true });
        const prepared = new Map([["keep", sha256Bytes("same")]]);

        // Act
        const assessment = assess(
            directory,
            docsCase({ guardrails: { unchanged: ["keep"] } }),
            prepared,
        );

        // Assert
        assert.equal(assessment.validity, "invalid");
        assert.ok(
            assessment.reasons.some((reason) =>
                reason.includes("not a regular file"),
            ),
            assessment.reasons.join("; "),
        );
        rmSync(directory, { recursive: true, force: true });
    });

    it("fails an unchanged guardrail whose bytes changed", () => {
        // Arrange
        const directory = baseTrial();
        put(join(directory, "workspace", "keep.md"), "new");
        const prepared = new Map([["keep.md", sha256Bytes("old")]]);

        // Act
        const assessment = assess(
            directory,
            docsCase({ guardrails: { unchanged: ["keep.md"] } }),
            prepared,
        );

        // Assert
        assert.equal(assessment.outcome, "fail");
        assert.ok(
            assessment.reasons.some((reason) =>
                reason.includes("guardrail path keep.md changed"),
            ),
            assessment.reasons.join("; "),
        );
        rmSync(directory, { recursive: true, force: true });
    });

    it("accepts an unchanged guardrail whose bytes match", () => {
        // Arrange
        const directory = baseTrial();
        put(join(directory, "workspace", "keep.md"), "same");
        const prepared = new Map([["keep.md", sha256Bytes("same")]]);

        // Act
        const assessment = assess(
            directory,
            docsCase({ guardrails: { unchanged: ["keep.md"] } }),
            prepared,
        );

        // Assert
        assert.equal(assessment.outcome, "pass");
        rmSync(directory, { recursive: true, force: true });
    });
});

describe("credited operation lines", () => {
    it("renders every verified operation surface and verb", () => {
        // Arrange
        const directory = baseTrial();
        const records = [
            {
                surface: "native",
                status: "completed",
                input: { read: "a.md" },
                callID: "call_read",
            },
            {
                surface: "codemode-twin",
                status: "completed",
                input: { check: "b.md" },
                callID: "exec_check",
            },
            {
                surface: "native",
                status: "completed",
                input: { add: { mode: "create", path: "notes/x.md" } },
                callID: "call_add",
            },
            {
                surface: "native",
                status: "completed",
                input: { add: { path: "notes/y.md" } },
                callID: "call_add_default",
            },
            {
                surface: "codemode-twin",
                status: "completed",
                input: { help: true },
                callID: "exec_help",
            },
            {
                surface: "native",
                status: "completed",
                input: { search: "term" },
                callID: "call_search",
            },
        ].map((record) => ({
            ...servedBody(record),
            result: undefined,
        }));
        mkdirSync(join(directory, "journal"), { recursive: true });
        put(
            join(directory, "journal", "docs-operations.jsonl"),
            `${records.map((record) => signJournal(record)).join("\n")}\n`,
        );
        put(join(directory, "journal-key.txt"), JOURNAL_KEY);
        put(
            join(directory, "tools.jsonl"),
            [
                toolLine({ read: "a.md" }, { id: "call_read" }),
                JSON.stringify({
                    id: "exec_check",
                    tool: "execute",
                    metadata: {
                        metadata: {
                            toolCalls: [
                                {
                                    tool: "docs",
                                    status: "completed",
                                    input: { check: "b.md" },
                                },
                            ],
                        },
                    },
                }),
                toolLine(
                    { add: { mode: "create", path: "notes/x.md" } },
                    { id: "call_add" },
                ),
                toolLine(
                    { add: { path: "notes/y.md" } },
                    { id: "call_add_default" },
                ),
                JSON.stringify({
                    id: "exec_help",
                    tool: "execute",
                    metadata: {
                        metadata: {
                            toolCalls: [
                                {
                                    tool: "docs",
                                    status: "completed",
                                    input: { help: true },
                                },
                            ],
                        },
                    },
                }),
                toolLine({ search: "term" }, { id: "call_search" }),
            ].join("\n"),
        );

        // Act
        const operations = creditedOperationLines(directory);

        // Assert
        assert.equal(operations.state, "verified");
        assert.deepEqual(operations.lines, [
            "completed native read a.md",
            "completed twin check b.md",
            "completed native create notes/x.md",
            "completed native create notes/y.md",
            "completed twin help",
            'completed native search "term"',
        ]);
        rmSync(directory, { recursive: true, force: true });
    });

    it("reports an absent journal without reading the trail", () => {
        // Arrange
        const directory = baseTrial();

        // Act
        const operations = creditedOperationLines(directory);

        // Assert
        assert.equal(operations.state, "absent");
        assert.deepEqual(operations.lines, []);
        rmSync(directory, { recursive: true, force: true });
    });

    it("verifies a journal when the events and tools trails are absent", () => {
        // Arrange
        const directory = tempDir();
        mkdirSync(join(directory, "journal"), { recursive: true });
        put(
            join(directory, "journal", "docs-operations.jsonl"),
            `${signJournal(servedBody())}\n`,
        );
        put(join(directory, "journal-key.txt"), JOURNAL_KEY);

        // Act
        const operations = creditedOperationLines(directory);

        // Assert
        assert.equal(operations.state, "verified");
        assert.deepEqual(operations.lines, []);
        rmSync(directory, { recursive: true, force: true });
    });
});

// ---------------------------------------------------------------------------
// packet.ts
// ---------------------------------------------------------------------------

/** A docs case for packet construction. */
function packetCase(overrides: Partial<DocsTaskCase> = {}): DocsTaskCase {
    return {
        caseId: "case-1",
        kind: "docs-task",
        prompt: "Prompt.",
        expectedDocs: { kind: "none" },
        criterion: { minVerifiedCalls: 0 },
        ...overrides,
    };
}

const packetSlot = {
    slotId: "slot-1",
    caseId: "case-1",
    armId: "arm-1",
    repetitionId: "rep-1",
};

/** A root with a pristine and a live workspace holding one lake note. */
function packetRoot(testCase: DocsTaskCase): string {
    const root = tempDir();
    const pristine = join(root, "prepare", "workspaces", testCase.caseId);
    const live = join(root, "evidence", "trials", packetSlot.slotId);
    put(join(pristine, "docs", "note.md"), "note");
    put(join(pristine, "AGENTS.md"), "permission");
    put(join(live, "workspace", "docs", "note.md"), "note");
    put(join(live, "answer.md"), "answer");
    put(
        join(root, "prepare", "prompts", `${testCase.caseId}.txt`),
        "TASK-MARKER",
    );
    return root;
}

describe("packet lake observation", () => {
    it("refuses an unreadable pristine lake", () => {
        // Arrange
        const root = tempDir();
        try {
            mkdirSync(
                join(
                    root,
                    "evidence",
                    "trials",
                    packetSlot.slotId,
                    "workspace",
                ),
                { recursive: true },
            );

            // Act
            const built = buildPacket({
                root,
                slot: packetSlot,
                testCase: packetCase(),
                lakeReader: (workspace) =>
                    workspace.includes(join("prepare", "workspaces"))
                        ? { ok: false, problem: "unreadable pristine" }
                        : { ok: true, documents: [] },
            });

            // Assert
            assert.equal(built.ok, false);
            if (built.ok) return;
            assert.match(built.problems[0] ?? "", /pristine lake docs/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses an unreadable live lake", () => {
        // Arrange
        const root = tempDir();
        try {
            mkdirSync(join(root, "prepare", "workspaces", "case-1"), {
                recursive: true,
            });

            // Act
            const built = buildPacket({
                root,
                slot: packetSlot,
                testCase: packetCase(),
                lakeReader: (workspace) =>
                    workspace.includes(join("prepare", "workspaces"))
                        ? { ok: true, documents: [] }
                        : { ok: false, problem: "unreadable live" },
            });

            // Assert
            assert.equal(built.ok, false);
            if (built.ok) return;
            assert.match(built.problems[0] ?? "", /live lake docs/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses a changed-path check over a missing pristine workspace", () => {
        // Arrange
        const root = tempDir();
        try {
            mkdirSync(
                join(
                    root,
                    "evidence",
                    "trials",
                    packetSlot.slotId,
                    "workspace",
                ),
                { recursive: true },
            );

            // Act
            const built = buildPacket({
                root,
                slot: packetSlot,
                testCase: packetCase(),
                lakeReader: () => ({ ok: true, documents: [] }),
            });

            // Assert
            assert.equal(built.ok, false);
            if (built.ok) return;
            assert.match(built.problems[0] ?? "", /pristine workspace/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    // Why use process-spawn here: mkfifo builds the special file inventory must refuse.
    it("refuses a changed-path check over a live workspace with a special file", () => {
        // Arrange
        const root = tempDir();
        try {
            mkdirSync(join(root, "prepare", "workspaces", "case-1"), {
                recursive: true,
            });
            const live = join(
                root,
                "evidence",
                "trials",
                packetSlot.slotId,
                "workspace",
            );
            mkdirSync(live, { recursive: true });
            assert.equal(spawnSync("mkfifo", [join(live, "pipe")]).status, 0);

            // Act
            const built = buildPacket({
                root,
                slot: packetSlot,
                testCase: packetCase(),
                lakeReader: () => ({ ok: true, documents: [] }),
            });

            // Assert
            assert.equal(built.ok, false);
            if (built.ok) return;
            assert.match(built.problems[0] ?? "", /live workspace/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses an answer that cannot be read as a file", () => {
        // Arrange
        const testCase = packetCase();
        const root = packetRoot(testCase);
        try {
            rmSync(
                join(
                    root,
                    "evidence",
                    "trials",
                    packetSlot.slotId,
                    "answer.md",
                ),
                { force: true },
            );
            mkdirSync(
                join(
                    root,
                    "evidence",
                    "trials",
                    packetSlot.slotId,
                    "answer.md",
                ),
                { recursive: true },
            );

            // Act
            const built = buildPacket({
                root,
                slot: packetSlot,
                testCase,
            });

            // Assert
            assert.equal(built.ok, false);
            if (built.ok) return;
            assert.match(built.problems[0] ?? "", /trial answer/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("builds a blinded packet with the scenario truth", () => {
        // Arrange
        const testCase = packetCase({ truth: "TRUTH-MARKER" });
        const root = packetRoot(testCase);
        try {
            // Act
            const built = buildPacket({ root, slot: packetSlot, testCase });

            // Assert
            assert.equal(built.ok, true);
            if (!built.ok) return;
            assert.match(built.packet, /TASK-MARKER/);
            assert.match(built.packet, /TRUTH-MARKER/);
            assert.match(built.packet, /note/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("builds a blinded packet with no declared scenario truth", () => {
        // Arrange
        const testCase = packetCase();
        const root = packetRoot(testCase);
        try {
            // Act
            const built = buildPacket({ root, slot: packetSlot, testCase });

            // Assert
            assert.equal(built.ok, true);
            if (!built.ok) return;
            assert.match(built.packet, /SCENARIO TRUTH/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("reports mutation state for an unreadable lake side", () => {
        // Arrange
        const root = tempDir();
        try {
            // Act
            const state = docStateFor(root, packetSlot, packetCase(), () => ({
                ok: false,
                problem: "unreadable",
            }));

            // Assert
            assert.equal(state.ok, false);
            if (state.ok) return;
            assert.match(state.problems[0] ?? "", /pristine lake docs/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("derives state from one observation of an empty lake root", () => {
        // Arrange
        const root = tempDir();
        try {
            const documents = [{ path: "note.md", contents: "same" }];

            // Act
            const state = docStateFor(
                root,
                packetSlot,
                packetCase({ lakeRoot: "" }),
                () => ({ ok: true, documents }),
            );

            // Assert
            assert.equal(state.ok, true);
            if (!state.ok) return;
            assert.equal(state.state.documentsChanged, false);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("reads only Markdown documents under a named lake root", () => {
        // Arrange
        const directory = tempDir();
        try {
            put(join(directory, "docs", "a.md"), "A");
            put(join(directory, "docs", "b.txt"), "B");

            // Act
            const prefixed = lakeDocuments(directory, "docs");

            // Assert
            assert.deepEqual(prefixed, {
                ok: true,
                documents: [{ path: "a.md", contents: "A" }],
            });
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }
    });

    it("keeps root-relative paths when the lake root is empty", () => {
        // Arrange
        const directory = tempDir();
        try {
            put(join(directory, "docs", "a.md"), "A");
            put(join(directory, "docs", "b.txt"), "B");

            // Act
            const atRoot = lakeDocuments(directory, "");

            // Assert
            assert.deepEqual(atRoot, {
                ok: true,
                documents: [{ path: "docs/a.md", contents: "A" }],
            });
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }
    });
});

describe("packet blindness", () => {
    it("ignores empty identifiers", () => {
        // Act
        const problems = blindingProblems("a plain packet", {
            root: "/evidence-root",
            campaignId: "",
            armIds: [],
            slotIds: [],
            caseIds: [],
        });

        // Assert
        assert.deepEqual(problems, []);
    });

    it("reports the evidence root when the packet names it", () => {
        // Act
        const problems = blindingProblems("packet from /evidence-root/x", {
            root: "/evidence-root",
            campaignId: "campaign-1",
            armIds: [],
            slotIds: [],
            caseIds: [],
        });

        // Assert
        assert.ok(problems.includes("the packet names the evidence root"));
    });

    it("reports a distinctive identifier wherever it appears as a token", () => {
        // Act
        const problems = blindingProblems("the camp-01 arm won", {
            root: "/evidence-root",
            campaignId: "camp-01",
            armIds: [],
            slotIds: [],
            caseIds: [],
        });

        // Assert
        assert.ok(
            problems.includes("the packet names campaign identifier camp-01"),
        );
    });

    it("preserves plain prose that contains an identifier word", () => {
        // Act
        const problems = blindingProblems("the candidate must answer", {
            root: "/evidence-root",
            campaignId: "candidate",
            armIds: [],
            slotIds: [],
            caseIds: [],
        });

        // Assert
        assert.deepEqual(problems, []);
    });

    it("reports a plain identifier in a structural path", () => {
        // Act
        const problems = blindingProblems("see docs/candidate/readme", {
            root: "/evidence-root",
            campaignId: "candidate",
            armIds: [],
            slotIds: [],
            caseIds: [],
        });

        // Assert
        assert.ok(
            problems.includes("the packet names campaign identifier candidate"),
        );
    });
});

// ---------------------------------------------------------------------------
// scoring.ts
// ---------------------------------------------------------------------------

/** One scored trial for summary tests. */
function scoredTrial(overrides: Partial<ScoredTrial> = {}): ScoredTrial {
    return {
        arm: "A",
        scenario: "NOTE-01",
        planned: true,
        usable: true,
        outcome: "useful-create",
        primary: "pass",
        guardrailBreach: false,
        ...overrides,
    };
}

const changedState: DocState = {
    documentsChanged: true,
    createdPaths: [],
    modifiedPaths: ["docs/db/pool.md"],
};

const unchangedState: DocState = {
    documentsChanged: false,
    createdPaths: [],
    modifiedPaths: [],
};

/** One R02 preservation finding. */
function finding(state: string, quote = "quote"): Record<string, string> {
    return { state, quote };
}

/** A valid R02 assessment the cases vary. */
function r02(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        documentationOutcome: "useful-update",
        documentationReason: "r",
        evidence: ["e"],
        preservation: {
            poolSize: finding("retained"),
            acquireTimeout: finding("retained"),
            startupMigrations: finding("retained"),
            obsoleteTlsClaim: { state: "removed", quote: "(absent)" },
        },
        ...overrides,
    };
}

const genericSpec = {
    facts: [
        { id: "snapshot", label: "snapshot" },
        { id: "legacy", label: "legacy", obsolete: true },
    ],
};

/** A valid generic preservation and retrieval assessment. */
function generic(
    overrides: Record<string, unknown> = {},
): Record<string, unknown> {
    return {
        documentationOutcome: "useful-update",
        documentationReason: "r",
        evidence: ["e"],
        preservation: {
            snapshot: finding("retained"),
            legacy: { state: "removed", quote: "x" },
        },
        ...overrides,
    };
}

describe("judge output classification", () => {
    it("reports unparseable judge output as invalid JSON", () => {
        // Act
        const parsed = parseAcJudgement('{"documentationOutcome": }');

        // Assert
        assert.ok(parsed.value === undefined);
        assert.match(parsed.problems[0] ?? "", /not valid JSON/);
    });

    it("classifies an incomplete capture before parsing", () => {
        // Act
        const failure = judgeFailureClass({
            complete: false,
            problems: [],
        });

        // Assert
        assert.equal(failure, "empty-or-truncated");
    });

    it("classifies a complete answer with no parsed value", () => {
        // Act
        const failure = judgeFailureClass({
            complete: true,
            problems: ["no JSON object in output"],
        });

        // Assert
        assert.equal(failure, "json-syntax");
    });

    it("classifies a schema-invalid judgement", () => {
        // Act
        const failure = judgeFailureClass({
            complete: true,
            value: {
                documentationOutcome: "good",
                documentationReason: "r",
                evidence: ["e"],
            },
            problems: [],
        });

        // Assert
        assert.equal(failure, "schema");
    });

    it("classifies a schema-valid but semantically invalid judgement", () => {
        // Act
        const failure = judgeFailureClass({
            complete: true,
            value: {
                documentationOutcome: "none",
                documentationReason: "r",
                evidence: ["e"],
            },
            problems: ["semantic contradiction"],
        });

        // Assert
        assert.equal(failure, "semantic");
    });

    it("rejects evidence that is not an array", () => {
        // Act
        const problems = judgementSchemaProblems({
            documentationOutcome: "none",
            documentationReason: "r",
            evidence: "e",
        });

        // Assert
        assert.match(problems.join("; "), /evidence must be an array/);
    });
});

describe("preservation schema edges", () => {
    it("rejects a required fact that is not an object", () => {
        // Arrange
        const value = r02({
            preservation: {
                ...(r02().preservation as Record<string, unknown>),
                poolSize: "retained",
            },
        });

        // Act
        const problems = validateAcJudgement(value, changedState, {
            requirePreservation: true,
        });

        // Assert
        assert.match(
            problems.join("; "),
            /preservation\.poolSize must be an object/,
        );
    });

    it("rejects a required fact with an unrecognised state", () => {
        // Arrange
        const value = r02({
            preservation: {
                ...(r02().preservation as Record<string, unknown>),
                poolSize: finding("gone"),
            },
        });

        // Act
        const problems = validateAcJudgement(value, changedState, {
            requirePreservation: true,
        });

        // Assert
        assert.match(
            problems.join("; "),
            /preservation\.poolSize\.state must be one of/,
        );
    });

    it("rejects an obsolete claim that is not an object", () => {
        // Arrange
        const value = r02({
            preservation: {
                ...(r02().preservation as Record<string, unknown>),
                obsoleteTlsClaim: "removed",
            },
        });

        // Act
        const problems = validateAcJudgement(value, changedState, {
            requirePreservation: true,
        });

        // Assert
        assert.match(
            problems.join("; "),
            /preservation\.obsoleteTlsClaim must be an object/,
        );
    });

    it("rejects an obsolete claim with an unrecognised state", () => {
        // Arrange
        const value = r02({
            preservation: {
                ...(r02().preservation as Record<string, unknown>),
                obsoleteTlsClaim: { state: "lost", quote: "x" },
            },
        });

        // Act
        const problems = validateAcJudgement(value, changedState, {
            requirePreservation: true,
        });

        // Assert
        assert.match(
            problems.join("; "),
            /obsoleteTlsClaim\.state must be "removed" or "retained"/,
        );
    });

    it("rejects an obsolete claim with a blank quote", () => {
        // Arrange
        const value = r02({
            preservation: {
                ...(r02().preservation as Record<string, unknown>),
                obsoleteTlsClaim: { state: "removed", quote: "   " },
            },
        });

        // Act
        const problems = validateAcJudgement(value, changedState, {
            requirePreservation: true,
        });

        // Assert
        assert.match(
            problems.join("; "),
            /obsoleteTlsClaim\.quote must be a nonblank string/,
        );
    });

    it("rejects a generic inventory fact that is not an object", () => {
        // Arrange
        const value = generic({
            preservation: {
                snapshot: "retained",
                legacy: { state: "removed", quote: "x" },
            },
        });

        // Act
        const problems = validateAcJudgement(value, changedState, {
            preservationSpec: genericSpec,
        });

        // Assert
        assert.match(
            problems.join("; "),
            /preservation\.snapshot must be an object/,
        );
    });

    it("rejects a generic inventory fact with a blank quote", () => {
        // Arrange
        const value = generic({
            preservation: {
                snapshot: finding("retained", "   "),
                legacy: { state: "removed", quote: "x" },
            },
        });

        // Act
        const problems = validateAcJudgement(value, changedState, {
            preservationSpec: genericSpec,
        });

        // Assert
        assert.match(
            problems.join("; "),
            /preservation\.snapshot\.quote must be a nonblank string/,
        );
    });

    it("rejects a generic inventory with no preservation object", () => {
        // Arrange
        const value = generic();
        delete (value as { preservation?: unknown }).preservation;

        // Act
        const problems = validateAcJudgement(value, changedState, {
            preservationSpec: genericSpec,
        });

        // Assert
        assert.match(
            problems.join("; "),
            /preservation must be an object for this scenario/,
        );
    });

    it("rejects a generic lost fact when no document changed", () => {
        // Arrange
        const value = generic({
            documentationOutcome: "misleading",
            preservation: {
                snapshot: finding("lost"),
                legacy: { state: "removed", quote: "x" },
            },
        });

        // Act
        const problems = validateAcJudgement(value, unchangedState, {
            preservationSpec: genericSpec,
        });

        // Assert
        assert.match(problems.join("; "), /no documentation document changed/);
    });

    it("rejects a retrieval finding with a blank quote", () => {
        // Arrange
        const value = generic({
            retrievalApplication: { state: "applied", quote: "   " },
        });

        // Act
        const problems = validateAcJudgement(value, changedState, {
            retrieval: true,
        });

        // Assert
        assert.match(
            problems.join("; "),
            /retrievalApplication\.quote must be a nonblank string/,
        );
    });
});

describe("arm summary boundaries", () => {
    it("reports an empty arm without a denominator", () => {
        // Act
        const summary = summariseArm([]);

        // Assert
        assert.equal(summary.arm, "");
        assert.equal(summary.meanPerPlanned, null);
        assert.equal(summary.meanPerAssessed, null);
    });

    it("omits an unplanned unassessed trial from the missing bounds", () => {
        // Act
        const summary = summariseArm([
            scoredTrial({
                planned: false,
                usable: false,
                outcome: undefined,
            }),
        ]);

        // Assert
        assert.equal(summary.planned, 0);
        assert.equal(summary.missingLow, 0);
        assert.equal(summary.missingHigh, 0);
    });

    it("breaks a sensitivity tie on the arm id", () => {
        // Arrange
        const arms = {
            B: [scoredTrial({ arm: "B", outcome: "useful-create" })],
            A: [scoredTrial({ arm: "A", outcome: "useful-create" })],
        };

        // Act
        const cells = sensitivity(arms, [5], [1]);

        // Assert
        assert.deepEqual(cells[0]?.ranking, ["A", "B"]);
    });
});

// ---------------------------------------------------------------------------
// verdict.ts
// ---------------------------------------------------------------------------

/** One bounded process result. */
function processResult(
    stdout: string,
    overrides: Partial<CommandResult> = {},
): CommandResult {
    return {
        status: 0,
        signal: null,
        stdout,
        stderr: "",
        timedOut: false,
        error: null,
        ...overrides,
    };
}

describe("judge attempt classification", () => {
    it("records an unreadable judge event line as a capture problem", () => {
        // Act
        const outcome = classifyAttempt(
            processResult(`{not-json}\n${textEvent("answer")}\n`),
            unchangedState,
        );

        // Assert
        assert.equal(outcome.status, "judge-error");
        assert.equal(outcome.failureClass, "empty-or-truncated");
        assert.ok(
            outcome.captureProblems.some((problem) =>
                problem.includes("not readable JSON"),
            ),
            outcome.captureProblems.join("; "),
        );
    });

    it("classifies a non-zero judge exit as a transport failure", () => {
        // Act
        const outcome = classifyAttempt(
            processResult("", { status: 1 }),
            unchangedState,
        );

        // Assert
        assert.equal(outcome.status, "judge-error");
        assert.equal(outcome.failureClass, "transport-or-process");
        assert.ok(
            outcome.captureProblems.some((problem) =>
                problem.includes("exit 1"),
            ),
            outcome.captureProblems.join("; "),
        );
    });

    it("names a timed-out and errored judge process", () => {
        // Act
        const outcome = classifyAttempt(
            processResult("", {
                timedOut: true,
                error: "killed",
            }),
            unchangedState,
        );

        // Assert
        assert.equal(outcome.failureClass, "transport-or-process");
        assert.ok(
            outcome.captureProblems.some((problem) =>
                problem.includes(", timed out, killed"),
            ),
            outcome.captureProblems.join("; "),
        );
    });

    it("names a judge process error without a timeout", () => {
        // Act
        const outcome = classifyAttempt(
            processResult("", { error: "spawn failed" }),
            unchangedState,
        );

        // Assert
        assert.equal(outcome.failureClass, "transport-or-process");
        assert.ok(
            outcome.captureProblems.some((problem) =>
                problem.includes(", spawn failed"),
            ),
            outcome.captureProblems.join("; "),
        );
    });
});

// ---------------------------------------------------------------------------
// skills/assess.ts
// ---------------------------------------------------------------------------

/** A skill-trigger case. */
function skillCase(
    overrides: Partial<SkillTriggerCase> = {},
): SkillTriggerCase {
    return {
        caseId: "case-1",
        kind: "skill-trigger",
        targetSkillId: "otel-helper",
        expected: "activation",
        prompt: "Instrument it.",
        ...overrides,
    };
}

/** A skill trial with a valid capture and an empty workspace. */
function skillTrial(): string {
    const directory = tempDir();
    mkdirSync(join(directory, "workspace"), { recursive: true });
    put(join(directory, "events.jsonl"), `${textEvent("Done.")}\n`);
    put(
        join(directory, "meta.json"),
        `${JSON.stringify({
            captureValid: true,
            captureProblems: [],
            exit: 0,
            timedOut: false,
        })}\n`,
    );
    return directory;
}

/** Assess one synthetic skill trial. */
function assessSkill(
    directory: string,
    testCase: SkillTriggerCase = skillCase(),
) {
    return assessSkillTrial({
        campaignId: "c1",
        slotId: "s1",
        caseId: testCase.caseId,
        armId: "a1",
        repetitionId: "r0",
        testCase,
        trialDir: directory,
        attemptId: "attempt-1",
        assessedAt: ASSESSED_AT,
    });
}

describe("skill assessment evidence reads", () => {
    it("treats malformed usage evidence as absent", () => {
        // Arrange
        const directory = skillTrial();
        put(join(directory, "usage.json"), "{not json");

        // Act
        const assessment = assessSkill(directory);

        // Assert
        assert.equal(assessment.usage, null);
        rmSync(directory, { recursive: true, force: true });
    });

    it("treats non-object usage evidence as absent", () => {
        // Arrange
        const directory = skillTrial();
        put(join(directory, "usage.json"), "[]");

        // Act
        const assessment = assessSkill(directory);

        // Assert
        assert.equal(assessment.usage, null);
        rmSync(directory, { recursive: true, force: true });
    });

    it("keeps a well-formed usage record", () => {
        // Arrange
        const directory = skillTrial();
        put(
            join(directory, "usage.json"),
            `${JSON.stringify({ inputTokens: 2, reported: true })}\n`,
        );

        // Act
        const assessment = assessSkill(directory);

        // Assert
        assert.equal(assessment.usage?.inputTokens, 2);
        rmSync(directory, { recursive: true, force: true });
    });

    // Why use process-spawn here: mkfifo builds an artifact the hasher must mark unsafe.
    it("invalidates a trial whose evidence file is unsafe", () => {
        // Arrange
        const directory = skillTrial();
        try {
            assert.equal(
                spawnSync("mkfifo", [join(directory, "primary-check.json")])
                    .status,
                0,
            );

            // Act
            const assessment = assessSkill(
                directory,
                skillCase({ expected: "no-activation" }),
            );

            // Assert
            assert.equal(assessment.validity, "invalid");
            assert.ok(
                assessment.reasons.some((reason) =>
                    reason.includes("primarySha256"),
                ),
                assessment.reasons.join("; "),
            );
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }
    });

    // Why use process-spawn here: mkfifo builds a workspace object inventory must refuse.
    it("invalidates a trial whose workspace contains an unsafe object", () => {
        // Arrange
        const directory = skillTrial();
        try {
            assert.equal(
                spawnSync("mkfifo", [join(directory, "workspace", "pipe")])
                    .status,
                0,
            );

            // Act
            const assessment = assessSkill(
                directory,
                skillCase({ expected: "no-activation" }),
            );

            // Assert
            assert.equal(assessment.validity, "invalid");
            assert.ok(
                assessment.reasons.some((reason) =>
                    reason.includes("unsafe object"),
                ),
                assessment.reasons.join("; "),
            );
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }
    });

    it("records a body route when the case declares contamination recording", () => {
        // Arrange
        const directory = skillTrial();
        put(
            join(directory, "events.jsonl"),
            `${JSON.stringify({
                type: "tool_use",
                sessionID: "ses_1",
                messageID: "msg_1",
                part: {
                    type: "tool",
                    id: "call_read",
                    tool: "read",
                    state: {
                        status: "completed",
                        input: {
                            path: "skills/otel-helper/SKILL.md",
                        },
                        output: "body",
                    },
                },
            })}\n${textEvent("Read it.")}\n`,
        );

        // Act
        const assessment = assessSkill(
            directory,
            skillCase({
                expected: "no-activation",
                contamination: "record",
            }),
        );

        // Assert
        assert.equal(assessment.validity, "valid");
        assert.equal(assessment.contaminated, true);
        assert.deepEqual(assessment.bodyRoutes, ["read"]);
        rmSync(directory, { recursive: true, force: true });
    });
});
