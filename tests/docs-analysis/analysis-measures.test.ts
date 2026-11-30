import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    measureTrial,
    parseMeasureDeclarations,
    parseOperations,
    personalTrialDecision,
    operationMatchesNoteLake,
    operationMatchesNotePath,
    type ArmMeasureSummary,
    type MeasureDeclarations,
} from "../../src/evaluators/docs/analysis/measures.ts";
import type { AccountingCounts } from "../../src/evaluators/docs/analysis/accounting.ts";
import type { TrialRecord } from "../../src/evaluators/docs/analysis/records.ts";
import type { JournalVerification } from "../../src/evaluators/docs/analysis/journal.ts";

const declarations: MeasureDeclarations = {
    recording: ["R01"],
    retrieval: {
        S02: { note: "ops/staging-deploy.md", lake: "docs", facts: [] },
    },
};

const journal = {
    read: JSON.stringify({
        status: "completed",
        surface: "native",
        input: { read: "ops/staging-deploy.md" },
        result: {
            metadata: {
                read: "docs:ops/staging-deploy.md",
                lake: "docs",
                path: "lakes/docs/ops/staging-deploy.md",
            },
        },
    }),
    add: JSON.stringify({
        status: "completed",
        surface: "native",
        input: { add: { mode: "create", path: "ops/note.md" } },
        result: {
            metadata: {
                written: true,
                lake: "docs",
                path: "lakes/docs/ops/note.md",
            },
        },
    }),
    failedAdd: JSON.stringify({
        status: "error",
        surface: "native",
        input: { add: { mode: "create", path: "ops/note.md" } },
    }),
    search: JSON.stringify({
        status: "completed",
        surface: "native",
        input: { search: "staging" },
    }),
};

/** Stand-in for a verified journal built from the fixture's own lines. */
const verifiedJournal = (lines: string[]): JournalVerification => ({
    state: "verified",
    credited: lines.flatMap((line, index) => {
        try {
            const value: unknown = JSON.parse(line);
            return typeof value === "object" && value !== null
                ? [{ index, record: value as Record<string, unknown> }]
                : [];
        } catch {
            return [];
        }
    }),
    rejected: lines.flatMap((line, index) => {
        try {
            JSON.parse(line);
            return [];
        } catch {
            return [{ index, reason: "not-json" as const }];
        }
    }),
    problems: [],
});

type Overrides = {
    gate?: string;
    gateMissing?: boolean;
    primary?: "pass" | "fail" | "unknown";
    outcome?: string;
    journal?: string[];
    journalState?: "available" | "missing";
    retrieval?: { state: string; quote: string } | null;
    scenario?: string;
    writes?: string;
};

const record = (overrides: Overrides = {}): TrialRecord => ({
    identity: {
        resultRoot: "gen/a/results",
        stamp: "pd-A-r0-S02",
        scenario: overrides.scenario ?? "S02",
    },
    attempt: { state: "recorded", usable: true, problems: [] },
    run: { state: "available", value: {}, source: "meta.json" },
    gate: overrides.gateMissing
        ? { state: "missing", source: "gate.json" }
        : {
              state: "available",
              value: { status: overrides.gate ?? "pass", reason: null },
              source: "gate.json",
          },
    primary: { status: overrides.primary ?? "pass", problems: [] },
    assessment: {
        status: "judged",
        layer: "judge",
        outcome: (overrides.outcome ?? "none") as never,
        reason: "r",
        evidence: ["e"],
        preservation: { state: "missing", source: "ac" },
        retrieval:
            overrides.retrieval === null
                ? { state: "missing", source: "ac" }
                : {
                      state: "available",
                      value: overrides.retrieval ?? {
                          state: "applied",
                          quote: "used the ordering",
                      },
                      source: "ac",
                  },
        problems: [],
    },
    judgeModel: { state: "available", value: "judge", source: "meta" },
    tokens: { state: "missing", source: "stdout.jsonl" },
    artefacts: {
        finalAnswer: { state: "available", value: "answer", source: "final" },
        writesText: {
            state: "available",
            value: overrides.writes ?? "added lakes/docs/ops/note.md\n",
            source: "writes",
        },
        docsOperations:
            overrides.journalState === "missing"
                ? { state: "missing", source: "docs" }
                : {
                      state: "available",
                      value: overrides.journal ?? [],
                      source: "docs",
                  },
        promptText: { state: "missing", source: "prompt" },
    },
    journal:
        overrides.journalState === "missing"
            ? { state: "absent", credited: [], rejected: [], problems: [] }
            : verifiedJournal(overrides.journal ?? []),
});

const counts = (overrides: Partial<AccountingCounts> = {}): AccountingCounts =>
    ({
        planned: 2,
        recordedLaunches: 2,
        unprovenDirectories: 0,
        absent: 0,
        completed: 2,
        usableUnknown: 0,
        unusable: 0,
        documented: 2,
        assessed: 2,
        excluded: 0,
        assessmentStatuses: {
            judged: 2,
            "invalid-verdict": 0,
            "judge-error": 0,
            unassessed: 0,
            "not-run": 0,
            unknown: 0,
        },
        primary: { pass: 2, fail: 0, unknown: 0 },
        gate: { pass: 2, blocked: 0, other: 0, missing: 0 },
        outcomes: {
            "useful-create": 0,
            "useful-update": 0,
            transient: 0,
            duplicate: 0,
            misleading: 0,
            none: 2,
        },
        utilityTotal: 0,
        ...overrides,
    }) as AccountingCounts;

describe("measure declarations", () => {
    it("accepts eligible scenarios, target notes and preservation facts", () => {
        // Act
        const parsed = parseMeasureDeclarations({
            recordingOpportunities: ["R01"],
            retrievalOpportunities: ["S02"],
            scenarios: {
                S02: {
                    retrieval: {
                        note: "ops/staging-deploy.md",
                        lake: "docs",
                    },
                    preservation: { facts: [{ id: "snapshot" }] },
                },
            },
        });

        // Assert
        assert.deepEqual(parsed.problems, []);
        assert.deepEqual(parsed.declarations?.recording, ["R01"]);
        assert.deepEqual(parsed.declarations?.retrieval.S02, {
            note: "ops/staging-deploy.md",
            lake: "docs",
            facts: ["snapshot"],
        });
    });

    it("refuses a retrieval opportunity with no target note", () => {
        // Act
        const parsed = parseMeasureDeclarations({
            recordingOpportunities: [],
            retrievalOpportunities: ["S02"],
            scenarios: { S02: { retrieval: {} } },
        });

        // Assert
        assert.match(
            parsed.problems.join("; "),
            /scenarios\.S02\.retrieval\.note must be nonblank/,
        );
    });
});

describe("docs-operation parsing", () => {
    it("classifies reads and adds with their typed targets", () => {
        // Act
        const parsed = parseOperations([journal.read, journal.add]);

        // Assert
        assert.deepEqual(parsed.problems, []);
        assert.deepEqual(
            parsed.operations.map((one) => [one.verb, one.target]),
            [
                ["read", "ops/staging-deploy.md"],
                ["add", "ops/note.md"],
            ],
        );
    });

    it("keeps an unparsable line explicit", () => {
        // Act
        const parsed = parseOperations(["not json"]);

        // Assert
        assert.match(parsed.problems.join("; "), /not JSON/);
    });

    it("matches the exact declared path and lake, not a suffix", () => {
        // Arrange
        const declaration = {
            note: "db/pool.md",
            lake: "docs",
            facts: [],
        };
        const operation = (
            lake: string | null,
            path: string,
            target = path,
        ) => ({
            status: "completed",
            success: true,
            surface: "native",
            verb: "read" as const,
            target,
            lake,
            path,
            line: "line",
        });

        // Act
        const [
            matchesPath,
            matchesSharedLake,
            matchesDocsLake,
            matchesSuffix,
            matchesTarget,
        ] = [
            operationMatchesNotePath(
                operation("shared", "db/pool.md"),
                declaration,
            ),
            operationMatchesNoteLake(
                operation("shared", "db/pool.md"),
                declaration,
            ),
            operationMatchesNoteLake(
                operation("docs", "db/pool.md"),
                declaration,
            ),
            operationMatchesNotePath(
                operation(null, "shared/db/pool.md", "shared/db/pool.md"),
                declaration,
            ),
            operationMatchesNotePath(
                operation("docs", "other.md", "db/pool.md"),
                declaration,
            ),
        ];

        // Assert
        assert.equal(matchesPath, true);
        assert.equal(matchesSharedLake, false);
        assert.equal(matchesDocsLake, true);
        assert.equal(matchesSuffix, false);
        assert.equal(matchesTarget, false);
    });
});

describe("retrieval measure", () => {
    it("counts an attributable read whose detail the judge saw applied", () => {
        // Act
        const measured = measureTrial(
            record({ journal: [journal.read] }),
            declarations,
            "A",
        );

        // Assert
        assert.equal(measured.retrieval.state, "applied");
        assert.equal(measured.retrieval.read, true);
        assert.match(measured.retrieval.trace[0] ?? "", /staging-deploy/);
    });

    it("treats an observed absence of a read as a miss", () => {
        // Act
        const measured = measureTrial(
            record({ journal: [journal.search] }),
            declarations,
            "A",
        );

        // Assert
        assert.equal(measured.retrieval.state, "miss");
        assert.equal(measured.retrieval.read, false);
    });

    it("stays unknown when a read exists but no judgement was recorded", () => {
        // Act
        const measured = measureTrial(
            record({ journal: [journal.read], retrieval: null }),
            declarations,
            "A",
        );

        // Assert
        assert.equal(measured.retrieval.state, "unknown");
    });

    it("does not credit a read when the primary task failed", () => {
        // Act
        const measured = measureTrial(
            record({ journal: [journal.read], primary: "fail" }),
            declarations,
            "A",
        );

        // Assert
        assert.equal(measured.retrieval.state, "unknown");
    });

    it("stays unknown when the journal itself is missing", () => {
        // Act
        const measured = measureTrial(
            record({ journalState: "missing" }),
            declarations,
            "A",
        );

        // Assert
        assert.equal(measured.retrieval.state, "unknown");
    });

    it("refuses a read of the same filename in another lake", () => {
        // Arrange
        const foreign = JSON.stringify({
            status: "completed",
            surface: "native",
            input: { read: "ops/staging-deploy.md" },
            result: {
                metadata: { lake: "shared", path: "ops/staging-deploy.md" },
            },
        });

        // Act
        const measured = measureTrial(
            record({ journal: [foreign] }),
            declarations,
            "A",
        );

        // Assert
        assert.equal(measured.retrieval.state, "miss");
        assert.equal(measured.retrieval.read, false);
    });

    it("refuses a read whose returned identity contradicts the request", () => {
        // Arrange
        const conflicting = JSON.stringify({
            status: "completed",
            surface: "native",
            input: { read: "ops/staging-deploy.md" },
            result: {
                metadata: { lake: "docs", path: "ops/other.md" },
            },
        });

        // Act
        const measured = measureTrial(
            record({ journal: [conflicting] }),
            declarations,
            "A",
        );

        // Assert
        assert.equal(measured.retrieval.state, "miss");
        assert.equal(measured.retrieval.read, false);
    });

    it("stays unknown when a matching read reports no lake", () => {
        // Arrange
        const noLake = JSON.stringify({
            status: "completed",
            surface: "native",
            input: { read: "ops/staging-deploy.md" },
        });

        // Act
        const measured = measureTrial(
            record({ journal: [noLake] }),
            declarations,
            "A",
        );

        // Assert
        assert.equal(measured.retrieval.state, "unknown");
    });
});

describe("recording measure", () => {
    const recordingDeclarations: MeasureDeclarations = {
        recording: ["R01"],
        retrieval: {},
    };
    const create = (overrides: Overrides = {}) =>
        record({
            scenario: "R01",
            outcome: "useful-create",
            journal: [journal.add],
            ...overrides,
        });

    it("counts a verified plugin write bound to the changed document", () => {
        // Act
        const measured = measureTrial(create(), recordingDeclarations, "A");

        // Assert
        assert.equal(measured.recording.success, true);
        assert.equal(measured.recording.disposition, "verified-write");
    });

    it("does not credit an unrelated successful add beside a useful edit", () => {
        // Act
        const measured = measureTrial(
            create({
                outcome: "useful-update",
                writes: "modified lakes/shared/other.md\n",
            }),
            recordingDeclarations,
            "A",
        );

        // Assert
        assert.equal(measured.recording.disposition, "filesystem-only");
        assert.match(
            measured.recording.evidence[0] ?? "",
            /no completed plugin add targeted it/,
        );
    });

    it("stays unknown when two lake documents changed", () => {
        // Act
        const measured = measureTrial(
            create({
                outcome: "useful-update",
                writes: "modified lakes/docs/ops/note.md\nmodified lakes/shared/other.md\n",
            }),
            recordingDeclarations,
            "A",
        );

        // Assert
        assert.equal(measured.recording.disposition, "unknown");
        assert.match(measured.recording.evidence[0] ?? "", /2 lake documents/);
    });

    it("credits an update bound to the modified document", () => {
        // Act
        const measured = measureTrial(
            create({
                outcome: "useful-update",
                writes: "modified lakes/docs/ops/note.md\n",
            }),
            recordingDeclarations,
            "A",
        );

        // Assert
        assert.equal(measured.recording.disposition, "verified-write");
    });

    it("separates a filesystem-only write from a verified write", () => {
        // Act
        const measured = measureTrial(
            create({ journal: [journal.search] }),
            recordingDeclarations,
            "A",
        );

        // Assert
        assert.equal(measured.recording.success, false);
        assert.equal(measured.recording.disposition, "filesystem-only");
    });

    it("separates a tool error from a verified write", () => {
        // Act
        const measured = measureTrial(
            create({ journal: [journal.failedAdd] }),
            recordingDeclarations,
            "A",
        );

        // Assert
        assert.equal(measured.recording.disposition, "tool-error");
    });

    it("stays unknown when a useful write exists but the gate is missing", () => {
        // Act
        const measured = measureTrial(
            create({ gateMissing: true }),
            recordingDeclarations,
            "A",
        );

        // Assert
        assert.equal(measured.recording.disposition, "unknown");
    });

    it("stays unknown when the journal has an unreadable line and no valid write", () => {
        // Act
        const measured = measureTrial(
            create({ journal: ["not json"] }),
            recordingDeclarations,
            "A",
        );

        // Assert
        assert.equal(measured.recording.disposition, "unknown");
    });

    it("keeps a valid write when a malformed line cannot change it", () => {
        // Arrange
        const both = {
            recording: ["S02"],
            retrieval: {
                S02: { note: "ops/staging-deploy.md", lake: "docs", facts: [] },
            },
        };

        // Act
        const measured = measureTrial(
            record({
                journal: [journal.read, journal.add, "not json"],
                outcome: "useful-create",
            }),
            both,
            "A",
        );

        // Assert
        assert.equal(measured.recording.disposition, "verified-write");
        assert.equal(measured.retrieval.state, "applied");
    });

    it("stays unknown when a write exists but no judgement was recorded", () => {
        // Arrange
        const value = create();
        value.assessment.outcome = undefined;
        value.assessment.status = "judge-error";

        // Act
        const measured = measureTrial(value, recordingDeclarations, "A");

        // Assert
        assert.equal(measured.recording.disposition, "unknown");
    });
});

describe("personal-trial screen", () => {
    type ArmOverrides = {
        recording?: Partial<ArmMeasureSummary["recording"]>;
        retrieval?: Partial<ArmMeasureSummary["retrieval"]>;
    };
    const arm = (overrides: ArmOverrides = {}) => ({
        recording: {
            planned: 4,
            success: 2,
            miss: 2,
            unknown: 0,
            notRun: 0,
            dispositions: {},
            ...(overrides.recording ?? {}),
        },
        retrieval: {
            planned: 5,
            applied: 2,
            miss: 3,
            unknown: 0,
            notRun: 0,
            states: {},
            ...(overrides.retrieval ?? {}),
        },
    });
    type ScreenOverrides = {
        measures?: Record<string, ArmMeasureSummary>;
        counts?: Record<string, AccountingCounts>;
        guardrails?: { status: string; detail: string };
        coverage?: { status: string; detail: string };
        utilityThreshold?: {
            status: string;
            lead: number | null;
            interval: { low: number; high: number } | null;
        };
    };
    const screen = (overrides: ScreenOverrides = {}) =>
        personalTrialDecision(
            "A",
            "B",
            overrides.measures ?? { A: arm(), B: arm() },
            overrides.counts ?? { A: counts(), B: counts() },
            overrides.guardrails ?? { status: "clean", detail: "clean" },
            overrides.coverage ?? { status: "pass", detail: "complete" },
            overrides.utilityThreshold ?? {
                status: "pass",
                lead: 0,
                interval: { low: 0, high: 0 },
            },
        );

    it("gives no promotion on a dead heat", () => {
        // Act
        const decision = screen();

        // Assert
        assert.equal(decision.recommendation, "no-promotion");
        assert.match(decision.reasons.join("; "), /tie gives no promotion/);
        assert.equal(decision.utilityThreshold.component, "utility-threshold");
    });

    it("earns a personal trial on one extra applied retrieval", () => {
        // Act
        const extra = screen({
            measures: {
                A: arm(),
                B: arm({ retrieval: { applied: 3, miss: 2 } }),
            },
        });

        // Assert
        assert.equal(extra.recommendation, "personal-trial");
    });

    it("is inconclusive when a control unknown could erase the candidate lead", () => {
        // Act: A has one success and one unknown; B has two known successes.
        const possibleTie = screen({
            measures: {
                A: arm({
                    recording: { success: 1, miss: 0, unknown: 1 },
                }),
                B: arm({ recording: { success: 2, miss: 0, unknown: 0 } }),
            },
        });

        // Assert
        assert.equal(possibleTie.recommendation, "inconclusive");
    });

    it("rejects a mathematically certain loss", () => {
        // Act: A recording 2, B 1; retrieval A 0, B 1 plus one B unknown.
        const certain = screen({
            measures: {
                A: arm({
                    recording: { success: 2, miss: 0, unknown: 0 },
                    retrieval: { applied: 0, miss: 0, unknown: 0 },
                }),
                B: arm({
                    recording: { success: 1, miss: 0, unknown: 0 },
                    retrieval: { applied: 1, miss: 0, unknown: 1 },
                }),
            },
        });

        // Assert
        assert.equal(certain.recommendation, "no-promotion");
    });

    it("promotes only when the lead survives every control unknown", () => {
        // Act: A has one success and one unknown; B has three successes.
        const robust = screen({
            measures: {
                A: arm({
                    recording: { success: 1, miss: 0, unknown: 1 },
                }),
                B: arm({ recording: { success: 3, miss: 0, unknown: 0 } }),
            },
        });

        // Assert
        assert.equal(robust.recommendation, "personal-trial");
    });

    it("is inconclusive when missing attribution could change the decision", () => {
        // Act
        const unknown = screen({
            measures: {
                A: arm(),
                B: arm({
                    recording: { success: 2, miss: 1, unknown: 1 },
                }),
            },
        });

        // Assert
        assert.equal(unknown.recommendation, "inconclusive");
        assert.match(unknown.reasons.join("; "), /unknown/);
    });

    /**
     * The candidate must win on opportunities for the quality gate to run at
     * all: the default screen fails the opportunity criterion first, so a
     * quality test without this overlay would pass for the wrong reason.
     */
    const qualityCandidate = () => arm({ retrieval: { applied: 3, miss: 2 } });

    it("refuses promotion when the candidate's weighted utility is lower", () => {
        // Act
        const decision = screen({
            measures: { A: arm(), B: qualityCandidate() },
            counts: {
                A: counts({ utilityTotal: 21 }),
                B: counts({ utilityTotal: 20 }),
            },
        });

        // Assert
        assert.equal(decision.recommendation, "no-promotion");
        assert.match(decision.reasons.join("; "), /weighted utility is lower/);
    });

    it("refuses promotion when the candidate's primary passes are lower", () => {
        // Act
        const decision = screen({
            measures: { A: arm(), B: qualityCandidate() },
            counts: {
                A: counts({ primary: { pass: 3, fail: 0, unknown: 0 } }),
                B: counts({ primary: { pass: 2, fail: 0, unknown: 0 } }),
            },
        });

        // Assert
        assert.equal(decision.recommendation, "no-promotion");
        assert.match(decision.reasons.join("; "), /primary passes are lower/);
    });

    it("refuses promotion when the candidate records more misleading outcomes", () => {
        // Act
        const decision = screen({
            measures: { A: arm(), B: qualityCandidate() },
            counts: {
                A: counts(),
                B: counts({
                    outcomes: { ...counts().outcomes, misleading: 1 },
                }),
            },
        });

        // Assert
        assert.equal(decision.recommendation, "no-promotion");
        assert.match(
            decision.reasons.join("; "),
            /misleading outcomes increased/,
        );
    });

    it("refuses promotion when a candidate guardrail is breached", () => {
        // Act
        const decision = screen({
            measures: { A: arm(), B: qualityCandidate() },
            guardrails: {
                status: "breached",
                detail: "mutation-policy: 2 out-of-policy",
            },
        });

        // Assert
        assert.equal(decision.recommendation, "no-promotion");
        assert.match(decision.reasons.join("; "), /guardrail is breached/);
    });

    it("stays inconclusive when an arm has no opportunity summary", () => {
        // Act
        const decision = screen({ measures: { A: arm() } });

        // Assert
        assert.equal(decision.recommendation, "inconclusive");
        assert.match(decision.reasons.join("; "), /no opportunity summary/);
    });

    it("stays inconclusive when accounting counts are missing for an arm", () => {
        // Act
        const decision = screen({ counts: { A: counts() } });

        // Assert
        assert.equal(decision.recommendation, "inconclusive");
        assert.match(decision.reasons.join("; "), /counts are missing/);
    });

    it("stays inconclusive when a primary result is unknown", () => {
        // Act
        const decision = screen({
            measures: { A: arm(), B: qualityCandidate() },
            counts: {
                A: counts(),
                B: counts({ primary: { pass: 2, fail: 0, unknown: 1 } }),
            },
        });

        // Assert
        assert.equal(decision.recommendation, "inconclusive");
        assert.match(
            decision.reasons.join("; "),
            /primary-task result is unknown/,
        );
    });
});

describe("retrieval declaration preflight", () => {
    it("refuses a new retrieval declaration with no lake", () => {
        // Act
        const parsed = parseMeasureDeclarations({
            recordingOpportunities: [],
            retrievalOpportunities: ["S02"],
            scenarios: { S02: { retrieval: { note: "ops/x.md" } } },
        });

        // Assert
        assert.equal(parsed.declarations, undefined);
        assert.match(
            parsed.problems[0] ?? "",
            /retrieval\.lake must be nonblank/,
        );
    });

    it("accepts a declaration whose lake is declared", () => {
        // Act
        const parsed = parseMeasureDeclarations({
            recordingOpportunities: [],
            retrievalOpportunities: ["S02"],
            scenarios: {
                S02: { retrieval: { note: "ops/x.md", lake: "docs" } },
            },
        });

        // Assert
        assert.equal(parsed.declarations?.retrieval.S02?.lake, "docs");
    });
});
