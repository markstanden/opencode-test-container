import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    isAssessmentKind,
    validateBundle,
    validateCampaign,
    validateSuite,
    type Parsed,
} from "../../src/contracts/validate.ts";
import { loadCampaignBundle, readJson } from "../../src/evidence/bundle.ts";
import { compareCodeUnits } from "../../src/contracts/ordering.ts";
import {
    EVALUATOR_VERSION,
    PACKAGE_NAME,
} from "../../src/contracts/version.ts";
import {
    artifactSha256,
    toolIdentityProblems,
    type ToolIdentity,
} from "../../src/evidence/tool-identity.ts";

/** The combined problems of a rejected document, or an empty string. */
function problemsText(parsed: Parsed<unknown>): string {
    return parsed.ok ? "" : parsed.problems.join("\n");
}

/** A minimal valid skill suite. */
function suite(overrides: Record<string, unknown> = {}): unknown {
    return {
        schemaVersion: 1,
        suiteId: "skills",
        assessment: "skill-activation",
        cases: [
            {
                caseId: "positive",
                kind: "skill-trigger",
                targetSkillId: "otel",
                expected: "activation",
                prompt: "Instrument it.",
            },
        ],
        ...overrides,
    };
}

/** A minimal valid docs suite. */
function docsSuite(overrides: Record<string, unknown> = {}): unknown {
    return {
        schemaVersion: 1,
        suiteId: "docs",
        assessment: "docs-recording",
        cases: [
            {
                caseId: "write",
                kind: "docs-task",
                prompt: "Record it.",
                expectedDocs: { kind: "create", target: "notes/otel.md" },
            },
        ],
        ...overrides,
    };
}

/** A skill suite whose single case carries the supplied field overrides. */
function skillCaseDocument(fields: Record<string, unknown> = {}): unknown {
    return suite({
        cases: [
            {
                caseId: "positive",
                kind: "skill-trigger",
                targetSkillId: "otel",
                expected: "activation",
                prompt: "Instrument it.",
                ...fields,
            },
        ],
    });
}

/** A docs suite whose single case carries the supplied field overrides. */
function docsCaseDocument(fields: Record<string, unknown> = {}): unknown {
    return docsSuite({
        cases: [
            {
                caseId: "write",
                kind: "docs-task",
                prompt: "Record it.",
                expectedDocs: { kind: "create", target: "notes/otel.md" },
                ...fields,
            },
        ],
    });
}

/** A minimal valid campaign. */
function campaign(overrides: Record<string, unknown> = {}): unknown {
    return {
        schemaVersion: 1,
        campaignId: "campaign-1",
        suite: { path: "suite.json" },
        subjects: [
            {
                armId: "baseline",
                skills: [{ id: "otel", path: "skills/otel" }],
            },
        ],
        schedule: {
            kind: "explicit",
            slots: [
                {
                    slotId: "s1",
                    caseId: "positive",
                    armId: "baseline",
                    repetitionId: "r0",
                },
            ],
        },
        runtime: {
            image: "localhost/otc:test",
            opencodeVersion: "2.2.6",
            provider: { route: "scripted", model: "p/m" },
            timeoutMs: 1000,
            network: "host",
        },
        budgets: { trials: 1, judgeAttempts: 0 },
        assessment: { kind: "skill-activation" },
        ...overrides,
    };
}

/** A minimal valid docs campaign. */
function docsCampaign(overrides: Record<string, unknown> = {}): unknown {
    return campaign({
        subjects: [{ armId: "baseline" }],
        schedule: {
            kind: "explicit",
            slots: [
                {
                    slotId: "s1",
                    caseId: "write",
                    armId: "baseline",
                    repetitionId: "r0",
                },
            ],
        },
        assessment: { kind: "docs-recording" },
        ...overrides,
    });
}

describe("suite document validation", () => {
    it("rejects a suite that is not an object", () => {
        // Act
        const parsed = validateSuite("not-an-object");

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /suite must be an object/);
    });

    it("rejects a suite schema version other than one", () => {
        // Act
        const parsed = validateSuite(suite({ schemaVersion: 2 }));

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /suite\.schemaVersion must be 1/);
    });

    it("rejects an unknown assessment kind", () => {
        // Act
        const parsed = validateSuite(suite({ assessment: "vibes" }));

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /suite\.assessment must be "skill-activation" or "docs-recording"/,
        );
    });

    it("rejects a suite whose cases field is not an array", () => {
        // Act
        const parsed = validateSuite(suite({ cases: "positive" }));

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /suite\.cases must be a non-empty array/,
        );
    });

    it("rejects a suite with no cases", () => {
        // Act
        const parsed = validateSuite(suite({ cases: [] }));

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /suite\.cases must be a non-empty array/,
        );
    });

    it("rejects a case that is not an object", () => {
        // Act
        const parsed = validateSuite(suite({ cases: ["positive"] }));

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /suite\.cases\[0\] must be an object/,
        );
    });

    it("rejects a case with an unknown kind", () => {
        // Act
        const parsed = validateSuite(
            suite({ cases: [{ caseId: "odd", kind: "other", prompt: "Go." }] }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /suite\.cases\[0\]\.kind must be "skill-trigger" or "docs-task"/,
        );
    });

    it("rejects a skill-trigger case with an unknown expectation", () => {
        // Act
        const parsed = validateSuite(skillCaseDocument({ expected: "maybe" }));

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /expected must be "activation" or "no-activation"/,
        );
    });

    it("rejects a skill-trigger case with an unknown contamination policy", () => {
        // Act
        const parsed = validateSuite(
            skillCaseDocument({ contamination: "maybe" }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /contamination must be "fail" or "record"/,
        );
    });

    it("rejects a non-boolean allowMissingTarget", () => {
        // Act
        const parsed = validateSuite(
            skillCaseDocument({ allowMissingTarget: "yes" }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /allowMissingTarget must be a boolean/,
        );
    });

    it("rejects a blank case prompt", () => {
        // Act
        const parsed = validateSuite(skillCaseDocument({ prompt: "   " }));

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /\.prompt must be a non-blank string/,
        );
    });

    it("rejects a file map that is not an object", () => {
        // Act
        const parsed = validateSuite(skillCaseDocument({ files: "README.md" }));

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /\.files must be an object/);
    });

    it("rejects an inline file path that escapes its root", () => {
        // Act
        const parsed = validateSuite(
            skillCaseDocument({ files: { "../escape.md": "# x" } }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /files has an unsafe path \.\.\/escape\.md/,
        );
    });

    it("rejects inline file contents that are not strings", () => {
        // Act
        const parsed = validateSuite(
            skillCaseDocument({ files: { "README.md": 7 } }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /files\.README\.md must be a string/,
        );
    });

    it("rejects an unsafe fixture path", () => {
        // Act
        const parsed = validateSuite(
            skillCaseDocument({ fixture: "../fixtures" }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /\.fixture must be a safe relative path/,
        );
    });

    it("rejects an unsafe lake root path", () => {
        // Act
        const parsed = validateSuite(
            docsCaseDocument({ lakeRoot: "/var/lake" }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /\.lakeRoot must be a safe relative path/,
        );
    });

    it("rejects a skill-trigger case in a docs suite", () => {
        // Act
        const parsed = validateSuite(
            suite({
                cases: [
                    {
                        caseId: "positive",
                        kind: "skill-trigger",
                        targetSkillId: "otel",
                        expected: "activation",
                        prompt: "Instrument it.",
                    },
                ],
                assessment: "docs-recording",
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /docs-recording suite may contain only docs-task cases/,
        );
    });
});

describe("docs-task case validation", () => {
    it("rejects expected docs that are not an object", () => {
        // Act
        const parsed = validateSuite(
            docsCaseDocument({ expectedDocs: "docs" }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /\.expectedDocs must be an object/);
    });

    it("rejects an unknown expected docs kind", () => {
        // Act
        const parsed = validateSuite(
            docsCaseDocument({ expectedDocs: { kind: "update" } }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /expectedDocs\.kind must be create, replace or none/,
        );
    });

    it("rejects an unsafe expected docs target", () => {
        // Act
        const parsed = validateSuite(
            docsCaseDocument({
                expectedDocs: { kind: "create", target: "../notes.md" },
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /expectedDocs\.target must be a safe relative lake path/,
        );
    });

    it("rejects an unsafe expected docs link", () => {
        // Act
        const parsed = validateSuite(
            docsCaseDocument({
                expectedDocs: { kind: "none", link: "/absolute.md" },
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /expectedDocs\.link must be a safe relative path/,
        );
    });

    it("rejects a retained-entry list that holds non-strings", () => {
        // Act
        const parsed = validateSuite(
            docsCaseDocument({
                expectedDocs: {
                    kind: "create",
                    target: "notes/otel.md",
                    retains: ["durable", 7],
                },
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /expectedDocs\.retains must be strings/,
        );
    });

    it("preserves expected retained and omitted entries", () => {
        // Arrange
        const value = docsCaseDocument({
            expectedDocs: {
                kind: "create",
                target: "notes/otel.md",
                retains: ["durable"],
                omits: ["secret"],
            },
        });

        // Act
        const parsed = validateSuite(value);

        // Assert
        assert.equal(parsed.ok, true);
        if (!parsed.ok) return;
        const first = parsed.value.cases[0];
        assert.ok(first?.kind === "docs-task");
        assert.deepEqual(first.expectedDocs, {
            kind: "create",
            target: "notes/otel.md",
            retains: ["durable"],
            omits: ["secret"],
        });
    });

    it("preserves criterion verbs", () => {
        // Arrange
        const value = docsCaseDocument({
            criterion: { minVerifiedCalls: 1, verbs: ["read", "write"] },
        });

        // Act
        const parsed = validateSuite(value);

        // Assert
        assert.equal(parsed.ok, true);
        if (!parsed.ok) return;
        const first = parsed.value.cases[0];
        assert.ok(first?.kind === "docs-task");
        assert.deepEqual(first.criterion, {
            minVerifiedCalls: 1,
            verbs: ["read", "write"],
        });
    });

    it("rejects a criterion that is not an object", () => {
        // Act
        const parsed = validateSuite(docsCaseDocument({ criterion: "read" }));

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /\.criterion must be an object/);
    });

    it("rejects a negative verified-call minimum", () => {
        // Act
        const parsed = validateSuite(
            docsCaseDocument({ criterion: { minVerifiedCalls: -1 } }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /criterion\.minVerifiedCalls must be a non-negative integer/,
        );
    });

    it("rejects criterion verbs that are not an array", () => {
        // Act
        const parsed = validateSuite(
            docsCaseDocument({
                criterion: { minVerifiedCalls: 0, verbs: "read" },
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /criterion\.verbs must be an array/);
    });

    it("rejects guardrails that are not an object", () => {
        // Act
        const parsed = validateSuite(docsCaseDocument({ guardrails: "keep" }));

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /\.guardrails must be an object/);
    });

    it("rejects guardrail entries that escape their root", () => {
        // Act
        const parsed = validateSuite(
            docsCaseDocument({ guardrails: { unchanged: ["../README.md"] } }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /guardrails\.unchanged must be safe relative paths/,
        );
    });

    it("preserves guardrails that omit the unchanged list", () => {
        // Arrange
        const value = docsCaseDocument({
            guardrails: { absent: ["notes/old.md"] },
        });

        // Act
        const parsed = validateSuite(value);

        // Assert
        assert.equal(parsed.ok, true);
        if (!parsed.ok) return;
        const first = parsed.value.cases[0];
        assert.ok(first?.kind === "docs-task");
        assert.deepEqual(first.guardrails, { absent: ["notes/old.md"] });
    });

    it("preserves valid guardrail lists", () => {
        // Arrange
        const value = docsCaseDocument({
            guardrails: {
                unchanged: ["notes/otel.md"],
                absent: ["notes/old.md"],
            },
        });

        // Act
        const parsed = validateSuite(value);

        // Assert
        assert.equal(parsed.ok, true);
        if (!parsed.ok) return;
        const first = parsed.value.cases[0];
        assert.ok(first?.kind === "docs-task");
        assert.deepEqual(first.guardrails, {
            unchanged: ["notes/otel.md"],
            absent: ["notes/old.md"],
        });
    });

    it("rejects a primary check that is not an object", () => {
        // Act
        const parsed = validateSuite(
            docsCaseDocument({ primaryCheck: "check" }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /\.primaryCheck must be an object/);
    });

    it("rejects a blank primary check directory", () => {
        // Act
        const parsed = validateSuite(
            docsCaseDocument({
                primaryCheck: {
                    id: "check",
                    directory: "",
                    script: "check.mjs",
                },
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /primaryCheck\.directory must be a non-blank path without NUL/,
        );
    });

    it("rejects a blank truth", () => {
        // Act
        const parsed = validateSuite(docsCaseDocument({ truth: "  " }));

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /\.truth must be a non-blank string/,
        );
    });
});

describe("campaign document validation", () => {
    it("rejects a campaign that is not an object", () => {
        // Act
        const parsed = validateCampaign("not-an-object");

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /campaign must be an object/);
    });

    it("rejects a campaign schema version other than one", () => {
        // Act
        const parsed = validateCampaign(campaign({ schemaVersion: 2 }));

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /campaign\.schemaVersion must be 1/);
    });

    it("rejects a suite reference that is not an object", () => {
        // Act
        const parsed = validateCampaign(campaign({ suite: "suite.json" }));

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /campaign\.suite\.path must be a safe relative path/,
        );
    });

    it("rejects a suite reference that escapes the campaign directory", () => {
        // Act
        const parsed = validateCampaign(
            campaign({ suite: { path: "../suite.json" } }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /campaign\.suite\.path must be a safe relative path/,
        );
    });

    it("rejects a suite digest that is not a SHA-256", () => {
        // Act
        const parsed = validateCampaign(
            campaign({ suite: { path: "suite.json", sha256: "abc" } }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /campaign\.suite\.sha256 must be a SHA-256/,
        );
    });

    it("rejects permissions that are not an object", () => {
        // Act
        const parsed = validateCampaign(campaign({ permissions: "allow" }));

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /campaign\.permissions must be an object/,
        );
    });

    it("preserves a valid permissions block", () => {
        // Arrange
        const value = campaign({ permissions: { network: true } });

        // Act
        const parsed = validateCampaign(value);

        // Assert
        assert.equal(parsed.ok, true);
        if (!parsed.ok) return;
        assert.deepEqual(parsed.value.permissions, { network: true });
    });

    it("rejects a campaign with no subjects", () => {
        // Act
        const parsed = validateCampaign(campaign({ subjects: [] }));

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /campaign\.subjects must be a non-empty array/,
        );
    });

    it("rejects a subject that is not an object", () => {
        // Act
        const parsed = validateCampaign(campaign({ subjects: ["baseline"] }));

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /campaign\.subjects\[0\] must be an object/,
        );
    });

    it("rejects a subject without a usable arm identity", () => {
        // Act
        const parsed = validateCampaign(
            campaign({ subjects: [{ armId: "not an id" }] }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /armId must match/);
    });

    it("rejects duplicate arm identities", () => {
        // Act
        const parsed = validateCampaign(
            campaign({
                subjects: [{ armId: "baseline" }, { armId: "baseline" }],
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /duplicate armId baseline/);
    });
});

describe("campaign subject declarations", () => {
    it("rejects a skills field that is not an array", () => {
        // Act
        const parsed = validateCampaign(
            campaign({ subjects: [{ armId: "baseline", skills: "otel" }] }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /campaign\.subjects\[0\]\.skills must be an array/,
        );
    });

    it("rejects a skill entry that is not an object", () => {
        // Act
        const parsed = validateCampaign(
            campaign({ subjects: [{ armId: "baseline", skills: ["otel"] }] }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /campaign\.subjects\[0\]\.skills\[0\] must be an object/,
        );
    });

    it("rejects a skill entry without a usable identity", () => {
        // Act
        const parsed = validateCampaign(
            campaign({
                subjects: [
                    {
                        armId: "baseline",
                        skills: [{ id: "not an id", path: "skills/otel" }],
                    },
                ],
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /skills\[0\]\.id must match/);
    });

    it("accepts a skill identity that begins with an underscore", () => {
        // Act
        const parsed = validateCampaign(
            campaign({
                subjects: [
                    {
                        armId: "baseline",
                        skills: [
                            { id: "_create-test", path: "skills/create-test" },
                        ],
                    },
                ],
            }),
        );

        // Assert
        assert.equal(parsed.ok, true);
    });

    it("rejects duplicate skill identities within one arm", () => {
        // Act
        const parsed = validateCampaign(
            campaign({
                subjects: [
                    {
                        armId: "baseline",
                        skills: [
                            { id: "otel", path: "skills/one" },
                            { id: "otel", path: "skills/two" },
                        ],
                    },
                ],
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /skills\[1\]\.id duplicates otel/);
    });

    it("rejects a plugins field that is not an array", () => {
        // Act
        const parsed = validateCampaign(
            campaign({ subjects: [{ armId: "baseline", plugins: "otel" }] }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /campaign\.subjects\[0\]\.plugins must be an array/,
        );
    });

    it("rejects a plugin entry that is not an object", () => {
        // Act
        const parsed = validateCampaign(
            campaign({ subjects: [{ armId: "baseline", plugins: ["otel"] }] }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /campaign\.subjects\[0\]\.plugins\[0\] must be an object/,
        );
    });

    it("rejects a plugin entry without a usable identity", () => {
        // Act
        const parsed = validateCampaign(
            campaign({
                subjects: [
                    {
                        armId: "baseline",
                        plugins: [{ id: "not an id", path: "plugins/oted" }],
                    },
                ],
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /plugins\[0\]\.id must match/);
    });

    it("rejects a blank plugin source path", () => {
        // Act
        const parsed = validateCampaign(
            campaign({
                subjects: [
                    { armId: "baseline", plugins: [{ id: "otel", path: "" }] },
                ],
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /plugins\[0\]\.path must be a local source path/,
        );
    });

    it("rejects plugin includes that escape their root", () => {
        // Act
        const parsed = validateCampaign(
            campaign({
                subjects: [
                    {
                        armId: "baseline",
                        plugins: [
                            {
                                id: "otel",
                                path: "plugins/otel",
                                include: ["../x"],
                            },
                        ],
                    },
                ],
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /plugins\[0\]\.include must be safe relative paths/,
        );
    });

    it("rejects a credential-named plugin option", () => {
        // Act
        const parsed = validateCampaign(
            campaign({
                subjects: [
                    {
                        armId: "baseline",
                        plugins: [
                            {
                                id: "otel",
                                path: "plugins/otel",
                                options: { token: "secret" },
                            },
                        ],
                    },
                ],
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /names a credential/);
    });

    it("preserves valid plugin includes", () => {
        // Arrange
        const value = campaign({
            subjects: [
                {
                    armId: "baseline",
                    plugins: [
                        {
                            id: "otel",
                            path: "plugins/otel",
                            include: ["dist/index.js"],
                        },
                    ],
                },
            ],
        });

        // Act
        const parsed = validateCampaign(value);

        // Assert
        assert.equal(parsed.ok, true);
        if (!parsed.ok) return;
        assert.deepEqual(parsed.value.subjects[0]?.plugins?.[0]?.include, [
            "dist/index.js",
        ]);
    });

    it("rejects an instructions field that is not an array", () => {
        // Act
        const parsed = validateCampaign(
            campaign({
                subjects: [{ armId: "baseline", instructions: "otel" }],
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /campaign\.subjects\[0\]\.instructions must be an array/,
        );
    });

    it("rejects an instruction entry that is not an object", () => {
        // Act
        const parsed = validateCampaign(
            campaign({
                subjects: [{ armId: "baseline", instructions: ["otel"] }],
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /campaign\.subjects\[0\]\.instructions\[0\] must be an object/,
        );
    });

    it("rejects a blank instruction source path", () => {
        // Act
        const parsed = validateCampaign(
            campaign({
                subjects: [
                    {
                        armId: "baseline",
                        instructions: [{ id: "brief", path: "" }],
                    },
                ],
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /instructions\[0\]\.path must be a local source path/,
        );
    });

    it("rejects an instruction entry without a usable identity", () => {
        // Act
        const parsed = validateCampaign(
            campaign({
                subjects: [
                    {
                        armId: "baseline",
                        instructions: [
                            { id: "not an id", path: "instructions/brief.md" },
                        ],
                    },
                ],
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /instructions\[0\]\.id must match/);
    });

    it("rejects an instruction destination that escapes its root", () => {
        // Act
        const parsed = validateCampaign(
            campaign({
                subjects: [
                    {
                        armId: "baseline",
                        instructions: [
                            {
                                id: "brief",
                                path: "instructions/brief.md",
                                as: "../AGENTS.md",
                            },
                        ],
                    },
                ],
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /instructions\[0\]\.as must be a safe relative path/,
        );
    });
});

describe("campaign schedule validation", () => {
    it("rejects an empty explicit schedule", () => {
        // Act
        const parsed = validateCampaign(
            campaign({ schedule: { kind: "explicit", slots: [] } }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /campaign\.schedule must be \{kind:"explicit", slots:\[\.\.\.\]\}/,
        );
    });

    it("rejects a slot that is not an object", () => {
        // Act
        const parsed = validateCampaign(
            campaign({ schedule: { kind: "explicit", slots: ["s1"] } }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /campaign\.schedule\.slots\[0\] must be an object/,
        );
    });

    it("rejects a slot missing its repetition identity", () => {
        // Act
        const parsed = validateCampaign(
            campaign({
                schedule: {
                    kind: "explicit",
                    slots: [
                        {
                            slotId: "s1",
                            caseId: "positive",
                            armId: "baseline",
                        },
                    ],
                },
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /repetitionId must match/);
    });

    it("rejects duplicate slot identities", () => {
        // Act
        const parsed = validateCampaign(
            campaign({
                schedule: {
                    kind: "explicit",
                    slots: [
                        {
                            slotId: "s1",
                            caseId: "positive",
                            armId: "baseline",
                            repetitionId: "r0",
                        },
                        {
                            slotId: "s1",
                            caseId: "positive",
                            armId: "baseline",
                            repetitionId: "r1",
                        },
                    ],
                },
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /duplicate slotId s1/);
    });
});

describe("campaign runtime validation", () => {
    it("rejects a runtime that is not an object", () => {
        // Act
        const parsed = validateCampaign(campaign({ runtime: "container" }));

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /campaign\.runtime must be an object/,
        );
    });

    it("rejects a non-positive runtime timeout", () => {
        // Arrange
        const value = campaign();
        const runtime = (value as { runtime: Record<string, unknown> }).runtime;
        runtime.timeoutMs = 0;

        // Act
        const parsed = validateCampaign(value);

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /campaign\.runtime\.timeoutMs must be positive/,
        );
    });

    it("rejects an unsupported runtime network mode", () => {
        // Arrange
        const value = campaign();
        const runtime = (value as { runtime: Record<string, unknown> }).runtime;
        runtime.network = "bridge";

        // Act
        const parsed = validateCampaign(value);

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /campaign\.runtime\.network must be "host" or "none"/,
        );
    });

    it("rejects a provider route that is not an object", () => {
        // Arrange
        const value = campaign();
        const runtime = (value as { runtime: Record<string, unknown> }).runtime;
        runtime.provider = "scripted";

        // Act
        const parsed = validateCampaign(value);

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /campaign\.runtime\.provider must be an object/,
        );
    });

    it("rejects a provider route without a route name", () => {
        // Arrange
        const value = campaign();
        const runtime = (value as { runtime: Record<string, unknown> }).runtime;
        runtime.provider = { model: "p/m" };

        // Act
        const parsed = validateCampaign(value);

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /provider\.route must be a non-blank/,
        );
    });

    it("rejects a model that is not provider-qualified", () => {
        // Arrange
        const value = campaign();
        const runtime = (value as { runtime: Record<string, unknown> }).runtime;
        runtime.provider = { route: "scripted", model: "m" };

        // Act
        const parsed = validateCampaign(value);

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /provider\.model must be "provider\/model"/,
        );
    });

    it("rejects a credential nested inside an overlay array", () => {
        // Arrange
        const value = campaign();
        const runtime = (value as { runtime: Record<string, unknown> }).runtime;
        runtime.provider = {
            route: "scripted",
            model: "p/m",
            overlay: { headers: [{ apiKey: "secret" }] },
        };

        // Act
        const parsed = validateCampaign(value);

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /headers\[0\]\.apiKey names a credential/,
        );
    });

    it("rejects a provider overlay that is not an object", () => {
        // Arrange
        const value = campaign();
        const runtime = (value as { runtime: Record<string, unknown> }).runtime;
        runtime.provider = { route: "scripted", model: "p/m", overlay: "x" };

        // Act
        const parsed = validateCampaign(value);

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /provider\.overlay must be an object/,
        );
    });

    it("rejects a passthrough environment that is not an array", () => {
        // Arrange
        const value = campaign();
        const runtime = (value as { runtime: Record<string, unknown> }).runtime;
        runtime.passthroughEnv = "OTC_TRIAL";

        // Act
        const parsed = validateCampaign(value);

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /passthroughEnv must be environment names/,
        );
    });

    it("rejects an invalid passthrough environment name", () => {
        // Arrange
        const value = campaign();
        const runtime = (value as { runtime: Record<string, unknown> }).runtime;
        runtime.passthroughEnv = ["BAD=NAME"];

        // Act
        const parsed = validateCampaign(value);

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /is not a valid environment name/);
    });

    it("rejects an unsupported container CLI", () => {
        // Arrange
        const value = campaign();
        const runtime = (value as { runtime: Record<string, unknown> }).runtime;
        runtime.containerCli = "docker";

        // Act
        const parsed = validateCampaign(value);

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /campaign\.runtime\.containerCli must be "podman"/,
        );
    });

    it("preserves a non-empty image identity in the runtime", () => {
        // Arrange
        const value = campaign();
        const runtime = (value as { runtime: Record<string, unknown> }).runtime;
        runtime.imageId = "sha256:abc";

        // Act
        const parsed = validateCampaign(value);

        // Assert
        assert.equal(parsed.ok, true);
        if (!parsed.ok) return;
        assert.equal(parsed.value.runtime.imageId, "sha256:abc");
    });

    it("omits an empty image identity from the runtime", () => {
        // Arrange
        const value = campaign();
        const runtime = (value as { runtime: Record<string, unknown> }).runtime;
        runtime.imageId = "";

        // Act
        const parsed = validateCampaign(value);

        // Assert
        assert.equal(parsed.ok, true);
        if (!parsed.ok) return;
        assert.equal("imageId" in parsed.value.runtime, false);
    });

    it("preserves the podman CLI and passthrough environment", () => {
        // Arrange
        const value = campaign();
        const runtime = (value as { runtime: Record<string, unknown> }).runtime;
        runtime.containerCli = "podman";
        runtime.passthroughEnv = ["OTC_TRIAL"];

        // Act
        const parsed = validateCampaign(value);

        // Assert
        assert.equal(parsed.ok, true);
        if (!parsed.ok) return;
        assert.equal(parsed.value.runtime.containerCli, "podman");
        assert.deepEqual(parsed.value.runtime.passthroughEnv, ["OTC_TRIAL"]);
    });
});

describe("campaign budgets validation", () => {
    it("rejects budgets that are not an object", () => {
        // Act
        const parsed = validateCampaign(campaign({ budgets: "small" }));

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /campaign\.budgets must be an object/,
        );
    });

    it("rejects a negative trial budget", () => {
        // Act
        const parsed = validateCampaign(
            campaign({ budgets: { trials: -1, judgeAttempts: 0 } }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /budgets\.trials must be a non-negative integer/,
        );
    });

    it("rejects a non-integer judge-attempt budget", () => {
        // Act
        const parsed = validateCampaign(
            campaign({ budgets: { trials: 1, judgeAttempts: 1.5 } }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /budgets\.judgeAttempts must be a non-negative integer/,
        );
    });
});

describe("campaign assessment validation", () => {
    it("rejects an assessment that is not an object", () => {
        // Act
        const parsed = validateCampaign(campaign({ assessment: "docs" }));

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /campaign\.assessment must be an object/,
        );
    });

    it("rejects an unknown assessment kind", () => {
        // Act
        const parsed = validateCampaign(
            campaign({ assessment: { kind: "vibes" } }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /assessment\.kind must be "skill-activation" or "docs-recording"/,
        );
    });

    it("rejects a judge model that is not provider-qualified", () => {
        // Act
        const parsed = validateCampaign(
            docsCampaign({
                assessment: {
                    kind: "docs-recording",
                    judge: { model: "judge" },
                },
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /assessment\.judge\.model must be provider\/model/,
        );
    });

    it("rejects a non-positive judge timeout", () => {
        // Act
        const parsed = validateCampaign(
            docsCampaign({
                assessment: {
                    kind: "docs-recording",
                    judge: { model: "p/judge", timeoutMs: 0 },
                },
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /judge\.timeoutMs must be a positive integer/,
        );
    });

    it("rejects a recovery registration that is not an object", () => {
        // Act
        const parsed = validateCampaign(
            docsCampaign({
                assessment: { kind: "docs-recording", recovery: "json-syntax" },
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /assessment\.recovery must be an object/,
        );
    });

    it("rejects a negative recovery version", () => {
        // Act
        const parsed = validateCampaign(
            docsCampaign({
                assessment: {
                    kind: "docs-recording",
                    recovery: {
                        version: -1,
                        maxRecoveriesPerSlot: 0,
                        recoveryCeiling: 0,
                        totalJudgeAttempts: 0,
                        eligibleFailureClasses: [],
                        requiresCompletionEvidence: true,
                        providerRequestLimit: null,
                    },
                },
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /recovery\.version must be a non-negative integer/,
        );
    });

    it("rejects a non-boolean completion-evidence requirement", () => {
        // Act
        const parsed = validateCampaign(
            docsCampaign({
                assessment: {
                    kind: "docs-recording",
                    recovery: {
                        version: 1,
                        maxRecoveriesPerSlot: 1,
                        recoveryCeiling: 1,
                        totalJudgeAttempts: 2,
                        eligibleFailureClasses: ["json-syntax"],
                        requiresCompletionEvidence: "yes",
                        providerRequestLimit: null,
                    },
                },
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /requiresCompletionEvidence must be a boolean/,
        );
    });

    it("rejects a fractional provider-request limit", () => {
        // Act
        const parsed = validateCampaign(
            docsCampaign({
                assessment: {
                    kind: "docs-recording",
                    recovery: {
                        version: 1,
                        maxRecoveriesPerSlot: 1,
                        recoveryCeiling: 1,
                        totalJudgeAttempts: 2,
                        eligibleFailureClasses: ["json-syntax"],
                        requiresCompletionEvidence: true,
                        providerRequestLimit: 1.5,
                    },
                },
            }),
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /providerRequestLimit must be an integer or null/,
        );
    });
});

describe("bundle cross-reference validation", () => {
    it("reports both documents when neither parses", () => {
        // Act
        const parsed = validateBundle("campaign", 7, "/c.json", "/s.json");

        // Assert
        assert.equal(parsed.ok, false);
        assert.deepEqual(problemsText(parsed).split("\n"), [
            "campaign must be an object",
            "suite must be an object",
        ]);
    });

    it("rejects a campaign whose assessment kind differs from the suite", () => {
        // Act
        const parsed = validateBundle(
            campaign(),
            docsSuite(),
            "/c.json",
            "/s.json",
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /does not match suite\.assessment docs-recording/,
        );
    });

    it("rejects a slot naming an unknown case", () => {
        // Act
        const parsed = validateBundle(
            campaign(),
            suite({
                cases: [
                    {
                        caseId: "other",
                        kind: "skill-trigger",
                        targetSkillId: "otel",
                        expected: "activation",
                        prompt: "Instrument it.",
                    },
                ],
            }),
            "/c.json",
            "/s.json",
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /names unknown caseId positive/);
    });

    it("rejects a slot naming an unknown arm", () => {
        // Act
        const parsed = validateBundle(
            campaign({
                schedule: {
                    kind: "explicit",
                    slots: [
                        {
                            slotId: "s1",
                            caseId: "positive",
                            armId: "ghost",
                            repetitionId: "r0",
                        },
                    ],
                },
            }),
            suite(),
            "/c.json",
            "/s.json",
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(problemsText(parsed), /names unknown armId ghost/);
    });

    it("rejects an arm that does not supply the target skill", () => {
        // Act
        const parsed = validateBundle(
            campaign({ subjects: [{ armId: "baseline" }] }),
            suite(),
            "/c.json",
            "/s.json",
        );

        // Assert
        assert.equal(parsed.ok, false);
        assert.match(
            problemsText(parsed),
            /arm baseline does not supply skill otel/,
        );
    });

    it("accepts a missing target skill when the case allows it", () => {
        // Act
        const parsed = validateBundle(
            campaign({ subjects: [{ armId: "baseline" }] }),
            skillCaseDocument({ allowMissingTarget: true }),
            "/c.json",
            "/s.json",
        );

        // Assert
        assert.equal(parsed.ok, true);
    });
});

describe("campaign document loading", () => {
    it("reads and validates a campaign and its suite once", () => {
        // Arrange
        const root = mkdtempSync(join(tmpdir(), "otc-contracts-load-"));
        const campaignPath = join(root, "campaign.json");
        writeFileSync(campaignPath, JSON.stringify(campaign()));
        writeFileSync(join(root, "suite.json"), JSON.stringify(suite()));

        try {
            // Act
            const loaded = loadCampaignBundle(campaignPath);

            // Assert
            assert.equal(loaded.ok, true);
            if (!loaded.ok) return;
            assert.match(loaded.value.campaignText, /campaign-1/);
            assert.match(loaded.value.campaignSha256, /^[0-9a-f]{64}$/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("reports a campaign file that cannot be read", () => {
        // Arrange
        const root = mkdtempSync(join(tmpdir(), "otc-contracts-missing-"));
        const campaignPath = join(root, "missing.json");

        try {
            // Act
            const loaded = loadCampaignBundle(campaignPath);

            // Assert
            assert.equal(loaded.ok, false);
            assert.match(problemsText(loaded), /missing\.json/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("reports campaign JSON that does not parse", () => {
        // Arrange
        const root = mkdtempSync(join(tmpdir(), "otc-contracts-badjson-"));
        const campaignPath = join(root, "campaign.json");
        writeFileSync(campaignPath, "{");

        try {
            // Act
            const loaded = loadCampaignBundle(campaignPath);

            // Assert
            assert.equal(loaded.ok, false);
            assert.match(problemsText(loaded), /campaign\.json: /);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("reports a suite file that cannot be read", () => {
        // Arrange
        const root = mkdtempSync(join(tmpdir(), "otc-contracts-nosuite-"));
        const campaignPath = join(root, "campaign.json");
        writeFileSync(campaignPath, JSON.stringify(campaign()));

        try {
            // Act
            const loaded = loadCampaignBundle(campaignPath);

            // Assert
            assert.equal(loaded.ok, false);
            assert.match(problemsText(loaded), /suite\.json/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("reports suite JSON that does not parse", () => {
        // Arrange
        const root = mkdtempSync(join(tmpdir(), "otc-contracts-badsuite-"));
        const campaignPath = join(root, "campaign.json");
        writeFileSync(campaignPath, JSON.stringify(campaign()));
        writeFileSync(join(root, "suite.json"), "{");

        try {
            // Act
            const loaded = loadCampaignBundle(campaignPath);

            // Assert
            assert.equal(loaded.ok, false);
            assert.match(problemsText(loaded), /suite\.json: /);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("rejects a suite whose bytes differ from the declared digest", () => {
        // Arrange
        const root = mkdtempSync(join(tmpdir(), "otc-contracts-sha-"));
        const campaignPath = join(root, "campaign.json");
        writeFileSync(
            campaignPath,
            JSON.stringify(
                campaign({
                    suite: {
                        path: "suite.json",
                        sha256: "b".repeat(64),
                    },
                }),
            ),
        );
        writeFileSync(join(root, "suite.json"), JSON.stringify(suite()));

        try {
            // Act
            const loaded = loadCampaignBundle(campaignPath);

            // Assert
            assert.equal(loaded.ok, false);
            assert.match(problemsText(loaded), /suite sha256 mismatch/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("reports a cross-reference failure from the loaded documents", () => {
        // Arrange
        const root = mkdtempSync(join(tmpdir(), "otc-contracts-xref-"));
        const campaignPath = join(root, "campaign.json");
        writeFileSync(
            campaignPath,
            JSON.stringify(
                campaign({
                    schedule: {
                        kind: "explicit",
                        slots: [
                            {
                                slotId: "s1",
                                caseId: "absent",
                                armId: "baseline",
                                repetitionId: "r0",
                            },
                        ],
                    },
                }),
            ),
        );
        writeFileSync(join(root, "suite.json"), JSON.stringify(suite()));

        try {
            // Act
            const loaded = loadCampaignBundle(campaignPath);

            // Assert
            assert.equal(loaded.ok, false);
            assert.match(problemsText(loaded), /names unknown caseId absent/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("reports a JSON file that cannot be read", () => {
        // Arrange
        const root = mkdtempSync(join(tmpdir(), "otc-contracts-readjson-"));
        const path = join(root, "absent.json");

        try {
            // Act
            const loaded = readJson(path);

            // Assert
            assert.equal(loaded.ok, false);
            assert.match(loaded.ok ? "" : loaded.problem, /absent\.json/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});

describe("assessment kind predicate", () => {
    it("accepts the skill-activation assessment kind", () => {
        // Act & Assert
        assert.equal(isAssessmentKind("skill-activation"), true);
    });

    it("accepts the docs-recording assessment kind", () => {
        // Act & Assert
        assert.equal(isAssessmentKind("docs-recording"), true);
    });

    it("rejects any other value", () => {
        // Act & Assert
        assert.equal(isAssessmentKind("vibes"), false);
    });
});

describe("deterministic string ordering", () => {
    it("returns a negative number when the left string sorts first", () => {
        // Act & Assert
        assert.equal(compareCodeUnits("a", "b"), -1);
    });

    it("returns a positive number when the left string sorts last", () => {
        // Act & Assert
        assert.equal(compareCodeUnits("b", "a"), 1);
    });

    it("returns zero for equal strings", () => {
        // Act & Assert
        assert.equal(compareCodeUnits("same", "same"), 0);
    });
});

describe("tool identity versioning", () => {
    const current: ToolIdentity = {
        name: PACKAGE_NAME,
        version: "1.2.3",
        evaluatorVersion: EVALUATOR_VERSION,
        artifactSha256: "a".repeat(64),
    };

    it("reports a frozen tool name that differs from the executing name", () => {
        // Arrange
        const frozen = { ...current, name: "another-tool" };

        // Act
        const problems = toolIdentityProblems(frozen, current);

        // Assert
        assert.deepEqual(problems, [
            "frozen tool name another-tool differs from executing @markstanden/opencode-test-container",
        ]);
    });

    it("reports a frozen evaluator version that differs from the executing version", () => {
        // Arrange
        const frozen = { ...current, evaluatorVersion: EVALUATOR_VERSION - 1 };

        // Act
        const problems = toolIdentityProblems(frozen, current);

        // Assert
        assert.deepEqual(problems, [
            `frozen evaluator version ${EVALUATOR_VERSION - 1} differs from executing ${EVALUATOR_VERSION}`,
        ]);
    });

    it("falls back to the dist tree when the module runs outside the package", () => {
        // Arrange
        const root = mkdtempSync(join(tmpdir(), "otc-contracts-fallback-"));
        mkdirSync(join(root, "dist"));
        writeFileSync(join(root, "package.json"), '{"name":"probe"}');
        writeFileSync(join(root, "dist", "artifact.ts"), "export {};\n");
        const moduleFile = join(root, "outside", "module.ts");

        try {
            // Act
            const digest = artifactSha256(root, moduleFile);

            // Assert
            assert.match(digest, /^[0-9a-f]{64}$/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("hashes a dist runtime tree selected from the module location", () => {
        // Arrange
        const root = mkdtempSync(join(tmpdir(), "otc-contracts-dist-"));
        mkdirSync(join(root, "dist"));
        writeFileSync(join(root, "package.json"), '{"name":"probe"}');
        const moduleFile = join(root, "dist", "artifact.ts");
        writeFileSync(moduleFile, "export {};\n");

        try {
            // Act
            const digest = artifactSha256(root, moduleFile);

            // Assert
            assert.match(digest, /^[0-9a-f]{64}$/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
