import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    appendFileSync,
    chmodSync,
    cpSync,
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import { createHmac } from "node:crypto";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
    deliveryCheck,
    freezeCampaign,
    freezeIdentity,
    frozenPath,
    identityOf,
    loadFrozen,
    type FrozenRecord,
} from "../../src/campaign/freeze.ts";
import {
    displayPath,
    loadPreparedManifest,
    manifestSha256,
    manifestText,
    normaliseCampaign,
    prepareCampaign,
    type PreparedManifest,
} from "../../src/campaign/prepare.ts";
import {
    launchSha256,
    planTrial,
    runCampaign,
    trialDirectory,
    type LaunchReceipt,
} from "../../src/campaign/run.ts";
import { selectedSlots } from "../../src/campaign/run-pure.ts";
import {
    assessCampaign,
    assessmentPath,
    publicationRefusal,
    readAssessments,
} from "../../src/campaign/assess.ts";
import {
    buildJudgePacketForSlot,
    checkedSelectionForSlot,
    claimsRoot,
    judgeCampaign,
    judgeSandboxPlanForSlot,
    packetPath,
    readJudgeAttempts,
    selectionPath,
} from "../../src/campaign/judge.ts";
import {
    advanceClaim,
    claimBudget,
    keyLockName,
    readClaims,
    releaseClaim,
    restartDisposition,
    type BudgetClaim,
} from "../../src/campaign/budget.ts";
import { appendLedgerEvent, readLedger } from "../../src/campaign/ledger.ts";
import { closeCampaign } from "../../src/campaign/close.ts";
import { sha256Bytes, sha256Of } from "../../src/contracts/canonical.ts";
import { loadCampaignBundle } from "../../src/evidence/bundle.ts";
import { toolIdentity } from "../../src/evidence/tool-identity.ts";
import { runCommand, type CommandResult } from "../../src/adapters/command.ts";
import type { ContainerPlan } from "../../src/adapters/podman/container.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const SKILLS = join(HERE, "..", "fixtures", "skill-basic");
const DOCS = join(HERE, "..", "fixtures", "docs-campaign");
const IMAGE_ID = `sha256:${"d".repeat(64)}`;
const NOW = "2026-11-20T00:00:00.000Z";

const fakeImage = async (
    command: string,
    args: readonly string[],
): Promise<CommandResult> => {
    assert.equal(command, "podman");
    return args.includes("inspect")
        ? {
              status: 0,
              signal: null,
              stdout: `${IMAGE_ID}\n`,
              stderr: "",
              timedOut: false,
              error: null,
          }
        : {
              status: 0,
              signal: null,
              stdout: "opencode v2.2.6\n",
              stderr: "",
              timedOut: false,
              error: null,
          };
};

/** Copy a fixture into a disposable directory. */
function fixtureCopy(fixture: string): { dir: string; campaignPath: string } {
    const dir = mkdtempSync(join(tmpdir(), "otc-cov-"));
    cpSync(fixture, dir, { recursive: true });
    return { dir, campaignPath: join(dir, "campaign.json") };
}

/** Read and patch a campaign document in place. */
function patchCampaign(
    campaignPath: string,
    mutate: (campaign: Record<string, unknown>) => void,
): void {
    const campaign = JSON.parse(readFileSync(campaignPath, "utf8")) as Record<
        string,
        unknown
    >;
    mutate(campaign);
    writeFileSync(
        campaignPath,
        `${JSON.stringify(campaign, null, 2)}\n`,
        "utf8",
    );
}

/** Read and patch a suite document in place. */
function patchSuite(
    suitePath: string,
    mutate: (suite: Record<string, unknown>) => void,
): void {
    const suite = JSON.parse(readFileSync(suitePath, "utf8")) as Record<
        string,
        unknown
    >;
    mutate(suite);
    writeFileSync(suitePath, `${JSON.stringify(suite, null, 2)}\n`, "utf8");
}

/** Prepare a fixture and return its disposable directory. */
function preparedSkill(
    mutateCampaign?: (campaign: Record<string, unknown>) => void,
): { dir: string; root: string; campaignPath: string } {
    const { dir, campaignPath } = fixtureCopy(SKILLS);
    if (mutateCampaign !== undefined)
        patchCampaign(campaignPath, mutateCampaign);
    const root = join(dir, "root");
    const prepared = prepareCampaign(campaignPath, root);
    assert.equal(
        prepared.ok,
        true,
        prepared.ok ? "" : prepared.problems.join("; "),
    );
    return { dir, root, campaignPath };
}

/** Prepare and freeze a skill fixture. */
async function frozenSkill(
    mutateCampaign?: (campaign: Record<string, unknown>) => void,
): Promise<{ dir: string; root: string; campaignPath: string }> {
    const made = preparedSkill(mutateCampaign);
    const frozen = await freezeCampaign(
        made.root,
        fakeImage as typeof runCommand,
        () => NOW,
    );
    assert.equal(frozen.ok, true, frozen.ok ? "" : frozen.problems.join("; "));
    return made;
}

/** Rewrite the prepared manifest and re-sign the frozen receipt. */
function editManifest(
    root: string,
    mutate: (manifest: PreparedManifest) => void,
): void {
    const path = join(root, "prepare", "manifest.json");
    const manifest = JSON.parse(readFileSync(path, "utf8")) as PreparedManifest;
    mutate(manifest);
    writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    const frozen = loadFrozen(root);
    assert.equal(frozen.ok, true);
    if (!frozen.ok) return;
    const record: FrozenRecord = {
        ...frozen.record,
        manifestSha256: manifestSha256(manifest),
    };
    record.freezeSha256 = freezeIdentity(identityOf(record));
    writeFileSync(
        frozenPath(root),
        `${JSON.stringify(record, null, 2)}\n`,
        "utf8",
    );
}

/** A scripted container for docs trials and judge dispatches. */
function docsContainer(
    options: {
        judgeResponses?: (slotId: string, attemptId: string) => string;
        prepareAnswerDirectory?: boolean;
    } = {},
) {
    return async (plan: ContainerPlan): Promise<CommandResult> => {
        if (plan.argv[0] === "node") {
            const failing = plan.argv[1]?.includes("fail.mjs") === true;
            return {
                status: failing ? 3 : 0,
                signal: null,
                stdout: "",
                stderr: failing ? "failed\n" : "",
                timedOut: false,
                error: null,
            };
        }
        if (plan.mounts.some((mount) => mount.target === "/judge/packet.md")) {
            const slotId = plan.labels?.["otc.slot"] ?? "";
            const attemptId = plan.labels?.["otc.attempt"] ?? "attempt-001";
            const response =
                options.judgeResponses?.(slotId, attemptId) ??
                JSON.stringify({
                    documentationOutcome: slotId.includes("useful")
                        ? "useful-create"
                        : "none",
                    documentationReason: "The evidence supports this outcome.",
                    evidence: ["docs/notes/otel.md"],
                });
            return {
                status: 0,
                signal: null,
                stdout: `${textEvent(response)}\n`,
                stderr: "",
                timedOut: false,
                error: null,
            };
        }
        const slotId = plan.labels?.["otc.slot"] ?? "";
        if (slotId === "useful-write") {
            const workspace = mountSource(plan, "/workspace");
            if (options.prepareAnswerDirectory === true) {
                mkdirSync(join(workspace, "answer.md"), { recursive: true });
            } else {
                mkdirSync(join(workspace, "docs", "notes"), {
                    recursive: true,
                });
                writeFileSync(
                    join(workspace, "docs", "notes", "otel.md"),
                    "# OpenTelemetry note\n\nName spans after the operation.\n",
                    "utf8",
                );
                writeJournal(plan);
            }
        }
        return {
            status: 0,
            signal: null,
            stdout: `${slotId === "useful-write" ? `${docsCallEvent()}\n` : ""}${textEvent(
                slotId === "useful-write"
                    ? "Recorded the convention."
                    : "Renamed the variable.",
            )}\n`,
            stderr: "",
            timedOut: false,
            error: null,
        };
    };
}

/** One completed text event. */
function textEvent(text: string): string {
    return JSON.stringify({
        type: "text",
        sessionID: "ses_cov",
        messageID: "msg_cov",
        part: { type: "text", text },
    });
}

/** The docs add call, as an OpenCode tool event. */
function docsCallEvent(): string {
    return JSON.stringify({
        type: "tool_use",
        sessionID: "ses_cov",
        messageID: "msg_cov",
        part: {
            type: "tool",
            id: "call_1",
            tool: "docs",
            state: {
                status: "completed",
                input: { add: { mode: "create" } },
                output: "repo:notes/otel.md — created.",
            },
        },
    });
}

/** The mount source for one container target. */
function mountSource(plan: ContainerPlan, target: string): string {
    const mount = plan.mounts.find((entry) => entry.target === target);
    assert.notEqual(mount, undefined);
    return (mount as { source: string }).source;
}

/** Write the signed operation journal for one useful trial. */
function writeJournal(plan: ContainerPlan): void {
    const journal = mountSource(plan, "/journal");
    const key = readFileSync(
        join(dirname(journal), "journal-key.txt"),
        "utf8",
    ).trim();
    const record = {
        schemaVersion: 1,
        tool: "docs",
        surface: "native",
        status: "completed",
        input: { add: { mode: "create" } },
        result: {
            content: "created",
            metadata: {
                written: true,
                lake: "repo",
                path: "notes/otel.md",
            },
        },
        sessionID: "ses_cov",
        messageID: "msg_cov",
        callID: "call_1",
    };
    const mac = createHmac("sha256", key)
        .update(JSON.stringify(record), "utf8")
        .digest("hex");
    writeFileSync(
        join(journal, "docs-operations.jsonl"),
        `${JSON.stringify({ ...record, mac })}\n`,
        "utf8",
    );
}

/** Prepare and freeze the docs fixture without running a slot. */
async function frozenDocs(
    mutateCampaign?: (campaign: Record<string, unknown>) => void,
): Promise<{ dir: string; root: string }> {
    const { dir, campaignPath } = fixtureCopy(DOCS);
    if (mutateCampaign !== undefined)
        patchCampaign(campaignPath, mutateCampaign);
    const root = join(dir, "root");
    const prepared = prepareCampaign(campaignPath, root);
    assert.equal(
        prepared.ok,
        true,
        prepared.ok ? "" : prepared.problems.join("; "),
    );
    const frozen = await freezeCampaign(
        root,
        fakeImage as typeof runCommand,
        () => NOW,
    );
    assert.equal(frozen.ok, true);
    return { dir, root };
}

/** Prepare, freeze, run and assess every docs slot. */
async function assessedDocs(): Promise<{ dir: string; root: string }> {
    const { dir, campaignPath } = fixtureCopy(DOCS);
    const root = join(dir, "root");
    const prepared = prepareCampaign(campaignPath, root);
    assert.equal(
        prepared.ok,
        true,
        prepared.ok ? "" : prepared.problems.join("; "),
    );
    const frozen = await freezeCampaign(
        root,
        fakeImage as typeof runCommand,
        () => NOW,
    );
    assert.equal(frozen.ok, true);
    const ran = await runCampaign(
        root,
        {},
        { runContainer: docsContainer(), now: () => NOW },
    );
    assert.equal(ran.ok, true, ran.problems.join("; "));
    const assessed = assessCampaign(root, { now: () => NOW });
    assert.equal(assessed.ok, true, assessed.problems.join("; "));
    return { dir, root };
}

describe("assessment publication refusal", () => {
    const ledger = (
        state: "open" | "closed" | "malformed",
        problems: string[] = [],
    ) => ({
        state,
        events: [],
        problems,
        closedAt: state === "closed" ? NOW : null,
    });

    it("refuses a closed ledger for the named slot", () => {
        // Act
        const refusal = publicationRefusal(ledger("closed"), "s1");

        // Assert
        assert.deepEqual(refusal, {
            kind: "closed",
            problems: ["campaign is closed; slot s1 was not assessed"],
        });
    });

    it("refuses a malformed ledger", () => {
        // Act
        const refusal = publicationRefusal(
            ledger("malformed", ["line 1 is not JSON"]),
            "s1",
        );

        // Assert
        assert.deepEqual(refusal, {
            kind: "malformed",
            problems: ["attempt ledger is malformed: line 1 is not JSON"],
        });
    });

    it("admits a readable ledger", () => {
        // Act
        const refusal = publicationRefusal(ledger("open"), "s1");

        // Assert
        assert.equal(refusal, null);
    });
});

describe("durable claims", () => {
    it("treats an unreadable claim file as reserved spend", () => {
        // Arrange
        const dir = mkdtempSync(join(tmpdir(), "otc-claim-"));
        try {
            const evidence = join(dir, "evidence");
            mkdirSync(join(evidence, "trial"), { recursive: true });
            writeFileSync(
                join(evidence, "trial", "trial-0001.claim"),
                "{ not json",
                "utf8",
            );

            // Act
            const claims = readClaims(evidence, "trial");

            // Assert
            assert.equal(claims.length, 1);
            assert.equal(claims[0]?.state, "reserved");
            assert.equal(
                claims[0]?.note,
                "unreadable claim treated as reserved",
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("treats a JSON claim that is not an object as reserved spend", () => {
        // Arrange
        const dir = mkdtempSync(join(tmpdir(), "otc-claim-"));
        try {
            const evidence = join(dir, "evidence");
            mkdirSync(join(evidence, "trial"), { recursive: true });
            writeFileSync(
                join(evidence, "trial", "trial-0001.claim"),
                "[]\n",
                "utf8",
            );

            // Act
            const claims = readClaims(evidence, "trial");

            // Assert
            assert.equal(claims.length, 1);
            assert.equal(claims[0]?.state, "reserved");
            assert.equal(
                claims[0]?.note,
                "unreadable claim treated as reserved",
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("treats an unknown claim state as reserved spend", () => {
        // Arrange
        const dir = mkdtempSync(join(tmpdir(), "otc-claim-"));
        try {
            const evidence = join(dir, "evidence");
            mkdirSync(join(evidence, "trial"), { recursive: true });
            writeFileSync(
                join(evidence, "trial", "trial-0001.claim"),
                `${JSON.stringify({ state: "lost" })}\n`,
                "utf8",
            );

            // Act
            const claims = readClaims(evidence, "trial");

            // Assert
            assert.equal(claims.length, 1);
            assert.equal(claims[0]?.state, "reserved");
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a zero ceiling without writing a claim", () => {
        // Arrange
        const dir = mkdtempSync(join(tmpdir(), "otc-claim-"));
        try {
            // Act
            const claimed = claimBudget(dir, "trial", 0);

            // Assert
            assert.equal(claimed.ok, false);
            if (claimed.ok) return;
            assert.match(claimed.reason, /invalid trial ceiling/);
            assert.equal(readClaims(dir, "trial").length, 0);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a fractional ceiling without writing a claim", () => {
        // Arrange
        const dir = mkdtempSync(join(tmpdir(), "otc-claim-"));
        try {
            // Act
            const claimed = claimBudget(dir, "trial", 1.5);

            // Assert
            assert.equal(claimed.ok, false);
            if (claimed.ok) return;
            assert.match(claimed.reason, /invalid trial ceiling/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("removes the logical key lock when the reservation is released", () => {
        // Arrange
        const dir = mkdtempSync(join(tmpdir(), "otc-claim-"));
        try {
            const evidence = join(dir, "evidence");
            const claimed = claimBudget(evidence, "trial", 1, {
                key: "slot:s1",
                at: NOW,
            });
            assert.equal(claimed.ok, true);
            if (!claimed.ok) return;
            const lock = join(
                evidence,
                "trial",
                keyLockName("trial", "slot:s1"),
            );
            unlinkSync(lock);

            // Act
            const released = releaseClaim(claimed.claim);

            // Assert
            assert.equal(released, true);
            assert.equal(existsSync(claimed.claim.path), false);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("does not release a claim whose persisted bytes are unreadable", () => {
        // Arrange
        const dir = mkdtempSync(join(tmpdir(), "otc-claim-"));
        try {
            const evidence = join(dir, "evidence");
            const claimed = claimBudget(evidence, "trial", 1, { at: NOW });
            assert.equal(claimed.ok, true);
            if (!claimed.ok) return;
            rmSync(claimed.claim.path);
            mkdirSync(claimed.claim.path);

            // Act
            const released = releaseClaim(claimed.claim);

            // Assert
            assert.equal(released, false);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("classifies every claim state for restart", () => {
        // Arrange
        const base: BudgetClaim = {
            kind: "trial",
            index: 1,
            path: "/claims/trial-0001.claim",
            state: "reserved",
            at: NOW,
            stamp: null,
            attemptId: null,
            note: null,
            key: null,
        };

        // Act
        const observed = (["reserved", "spawned", "closed"] as const).map(
            (state) => restartDisposition({ ...base, state }),
        );

        // Assert
        assert.deepEqual(observed, ["unresolved", "unknown-outcome", null]);
    });

    it("refuses to advance a claim whose state changed underneath it", () => {
        // Arrange
        const dir = mkdtempSync(join(tmpdir(), "otc-claim-"));
        try {
            const evidence = join(dir, "evidence");
            const claimed = claimBudget(evidence, "trial", 1, { at: NOW });
            assert.equal(claimed.ok, true);
            if (!claimed.ok) return;
            const current = JSON.parse(
                readFileSync(claimed.claim.path, "utf8"),
            ) as Record<string, unknown>;
            current.stamp = "other";
            writeFileSync(
                claimed.claim.path,
                `${JSON.stringify(current, null, 2)}\n`,
                "utf8",
            );

            // Act & Assert
            assert.throws(
                () => advanceClaim(claimed.claim, "spawned"),
                /changed ownership/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe("preparation refusals", () => {
    it("copies declared permissions into the normalised campaign", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(SKILLS);
        try {
            patchCampaign(campaignPath, (campaign) => {
                campaign.permissions = { edit: "allow" };
            });
            const root = join(dir, "root");

            // Act
            const prepared = prepareCampaign(campaignPath, root);

            // Assert
            assert.equal(
                prepared.ok,
                true,
                prepared.ok ? "" : prepared.problems.join("; "),
            );
            if (!prepared.ok) return;
            assert.deepEqual(prepared.manifest.campaign.permissions, {
                edit: "allow",
            });
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a skill bundle with no SKILL.md", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(SKILLS);
        try {
            rmSync(join(dir, "skills", "otel-helper", "SKILL.md"));

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(prepared.problems.join("; "), /has no SKILL\.md/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a SKILL.md that is not a regular file", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(SKILLS);
        try {
            rmSync(join(dir, "skills", "otel-helper", "SKILL.md"));
            mkdirSync(join(dir, "skills", "otel-helper", "SKILL.md"));

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(prepared.problems.join("; "), /is not a file/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a plugin whose source path is missing", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(SKILLS);
        try {
            patchCampaign(campaignPath, (campaign) => {
                const subjects = campaign.subjects as Array<
                    Record<string, unknown>
                >;
                subjects[0]!.plugins = [
                    { id: "otel-plugin", path: "plugins/missing" },
                ];
            });

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(prepared.problems.join("; "), /does not exist/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a plugin with no package.json", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(SKILLS);
        try {
            patchCampaign(campaignPath, (campaign) => {
                const subjects = campaign.subjects as Array<
                    Record<string, unknown>
                >;
                subjects[0]!.plugins = [
                    { id: "otel-plugin", path: "skills/otel-helper" },
                ];
            });

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(
                prepared.problems.join("; "),
                /package\.json is missing/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("stages a plugin include list and options", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(SKILLS);
        try {
            mkdirSync(join(dir, "plugins", "otel-plugin"), { recursive: true });
            writeFileSync(
                join(dir, "plugins", "otel-plugin", "package.json"),
                "{}\n",
                "utf8",
            );
            writeFileSync(
                join(dir, "plugins", "otel-plugin", "index.js"),
                "export {};\n",
                "utf8",
            );
            patchCampaign(campaignPath, (campaign) => {
                const subjects = campaign.subjects as Array<
                    Record<string, unknown>
                >;
                subjects[0]!.plugins = [
                    {
                        id: "otel-plugin",
                        path: "plugins/otel-plugin",
                        include: ["package.json", "index.js"],
                        options: { mode: "strict" },
                    },
                ];
            });

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(
                prepared.ok,
                true,
                prepared.ok ? "" : prepared.problems.join("; "),
            );
            if (!prepared.ok) return;
            assert.deepEqual(prepared.manifest.subjects[0]?.plugins, [
                {
                    id: "otel-plugin",
                    path: "subjects/skill-only/plugins/otel-plugin",
                    options: { mode: "strict" },
                },
            ]);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a plugin tree that escapes its source", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(SKILLS);
        try {
            mkdirSync(join(dir, "plugins", "otel-plugin"), { recursive: true });
            writeFileSync(
                join(dir, "plugins", "otel-plugin", "package.json"),
                "{}\n",
                "utf8",
            );
            symlinkSync(
                "/etc/passwd",
                join(dir, "plugins", "otel-plugin", "escape"),
            );
            patchCampaign(campaignPath, (campaign) => {
                const subjects = campaign.subjects as Array<
                    Record<string, unknown>
                >;
                subjects[0]!.plugins = [
                    {
                        id: "otel-plugin",
                        path: "plugins/otel-plugin",
                        include: ["package.json", "escape"],
                    },
                ];
            });

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(prepared.problems.join("; "), /escapes/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses an instruction whose source path is missing", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(SKILLS);
        try {
            patchCampaign(campaignPath, (campaign) => {
                const subjects = campaign.subjects as Array<
                    Record<string, unknown>
                >;
                subjects[0]!.instructions = [
                    { id: "house", path: "AGENTS-missing.md" },
                ];
            });

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(prepared.problems.join("; "), /does not exist/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses an instruction that is not a file", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(SKILLS);
        try {
            patchCampaign(campaignPath, (campaign) => {
                const subjects = campaign.subjects as Array<
                    Record<string, unknown>
                >;
                subjects[0]!.instructions = [{ id: "house", path: "skills" }];
            });

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(prepared.problems.join("; "), /not a file/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("stages an instruction at the default AGENTS.md destination", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(SKILLS);
        try {
            patchCampaign(campaignPath, (campaign) => {
                const subjects = campaign.subjects as Array<
                    Record<string, unknown>
                >;
                subjects[0]!.instructions = [
                    { id: "house", path: "suite.json" },
                ];
            });

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(
                prepared.ok,
                true,
                prepared.ok ? "" : prepared.problems.join("; "),
            );
            if (!prepared.ok) return;
            assert.deepEqual(prepared.manifest.subjects[0]?.instructions, [
                {
                    id: "house",
                    path: "subjects/skill-only/instructions/house/AGENTS.md",
                    as: "AGENTS.md",
                },
            ]);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses two instructions that stage to the same destination", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(SKILLS);
        try {
            patchCampaign(campaignPath, (campaign) => {
                const subjects = campaign.subjects as Array<
                    Record<string, unknown>
                >;
                subjects[0]!.instructions = [
                    { id: "house", path: "suite.json" },
                    { id: "house", path: "suite.json" },
                ];
            });

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(prepared.problems.join("; "), /colliding subject/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a primary check directory that is missing", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(DOCS);
        try {
            patchSuite(join(dir, "suite.json"), (suite) => {
                const cases = suite.cases as Array<Record<string, unknown>>;
                cases[0]!.primaryCheck = {
                    id: "pass",
                    directory: "checkers-missing",
                    script: "pass.mjs",
                };
            });

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(prepared.problems.join("; "), /primary check/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a primary check directory that is a file", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(DOCS);
        try {
            patchSuite(join(dir, "suite.json"), (suite) => {
                const cases = suite.cases as Array<Record<string, unknown>>;
                cases[0]!.primaryCheck = {
                    id: "pass",
                    directory: "campaign.json",
                    script: "pass.mjs",
                };
            });

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(
                prepared.problems.join("; "),
                /directory is not a directory/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a primary check whose declared script is missing", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(DOCS);
        try {
            patchSuite(join(dir, "suite.json"), (suite) => {
                const cases = suite.cases as Array<Record<string, unknown>>;
                cases[0]!.primaryCheck = {
                    id: "pass",
                    directory: "checkers",
                    script: "missing.mjs",
                };
            });

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(prepared.problems.join("; "), /is not a file/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a primary check tree that escapes its source", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(DOCS);
        try {
            symlinkSync("/etc/passwd", join(dir, "checkers", "escape"));
            patchSuite(join(dir, "suite.json"), (suite) => {
                const cases = suite.cases as Array<Record<string, unknown>>;
                cases[0]!.primaryCheck = {
                    id: "pass",
                    directory: "checkers",
                    script: "pass.mjs",
                };
            });

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(prepared.problems.join("; "), /escapes/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a case fixture that is missing", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(DOCS);
        try {
            patchSuite(join(dir, "suite.json"), (suite) => {
                const cases = suite.cases as Array<Record<string, unknown>>;
                cases[0]!.fixture = "workspace-missing";
            });

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(prepared.problems.join("; "), /does not exist/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a case fixture that is a file", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(DOCS);
        try {
            patchSuite(join(dir, "suite.json"), (suite) => {
                const cases = suite.cases as Array<Record<string, unknown>>;
                cases[0]!.fixture = "campaign.json";
            });

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(
                prepared.problems.join("; "),
                /fixture is not a directory/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a case fixture tree that escapes its source", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(DOCS);
        try {
            mkdirSync(join(dir, "bad-workspace"), { recursive: true });
            symlinkSync("/etc/passwd", join(dir, "bad-workspace", "escape"));
            patchSuite(join(dir, "suite.json"), (suite) => {
                const cases = suite.cases as Array<Record<string, unknown>>;
                cases[0]!.fixture = "bad-workspace";
            });

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(prepared.problems.join("; "), /escapes/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a root that contains a staged input", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(SKILLS);
        try {
            // Act
            const prepared = prepareCampaign(campaignPath, dirname(dir));

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(prepared.problems.join("; "), /contains staged input/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("reports a root whose parent cannot be created", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(SKILLS);
        try {
            const blocker = join(dir, "blocker");
            writeFileSync(blocker, "not a directory\n", "utf8");

            // Act
            const prepared = prepareCampaign(
                campaignPath,
                join(blocker, "root"),
            );

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(prepared.problems.join("; "), /could not be created/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("reports a prepared manifest that is not JSON", () => {
        // Arrange
        const made = preparedSkill();
        try {
            writeFileSync(
                join(made.root, "prepare", "manifest.json"),
                "{ not json",
                "utf8",
            );

            // Act
            const loaded = loadPreparedManifest(made.root);

            // Assert
            assert.equal(loaded.ok, false);
            if (loaded.ok) return;
            assert.match(loaded.problem, /not a readable manifest/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("reports an unsupported prepared manifest schema", () => {
        // Arrange
        const made = preparedSkill();
        try {
            writeFileSync(
                join(made.root, "prepare", "manifest.json"),
                `${JSON.stringify({ schemaVersion: 2 })}\n`,
                "utf8",
            );

            // Act
            const loaded = loadPreparedManifest(made.root);

            // Assert
            assert.equal(loaded.ok, false);
            if (loaded.ok) return;
            assert.match(loaded.problem, /unsupported schemaVersion/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("renders the canonical manifest text", () => {
        // Arrange
        const made = preparedSkill();
        try {
            const loaded = loadPreparedManifest(made.root);
            assert.equal(loaded.ok, true);
            if (!loaded.ok) return;

            // Act
            const text = manifestText(loaded.manifest);

            // Assert
            assert.match(text, /"campaignId"/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("renders the display basename of a path", () => {
        // Arrange
        const path = "/a/b/c.txt";

        // Act
        const name = displayPath(path);

        // Assert
        assert.equal(name, "c.txt");
    });

    it("refuses a skill whose symlink resolves to a directory inside the staged tree", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(SKILLS);
        try {
            symlinkSync(".", join(dir, "skills", "otel-helper", "self"));

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(
                prepared.problems.join("; "),
                /arm skill-only: .*resolves to a non-regular file/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a workspace whose symlink resolves to a directory at inventory", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(DOCS);
        try {
            symlinkSync(".", join(dir, "workspace", "self"));

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(
                prepared.problems.join("; "),
                /case (useful-write|restraint|primary-failure): .*resolves to a non-regular file/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a primary check whose symlink resolves to a directory at checker inventory", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(DOCS);
        try {
            symlinkSync(".", join(dir, "checkers", "self"));

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(
                prepared.problems.join("; "),
                /case .* primary check: .*resolves to a non-regular file/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a root that already exists as a dangling symlink without removing it", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(SKILLS);
        try {
            const root = join(dir, "root");
            symlinkSync(join(dir, "nowhere"), root);

            // Act
            const prepared = prepareCampaign(campaignPath, root);

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(
                prepared.problems.join("; "),
                /already exists; prepare needs a fresh root/,
            );
            assert.equal(lstatSync(root).isSymbolicLink(), true);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("reports a root whose final component cannot be created", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(SKILLS);
        try {
            const root = join(dir, "r".repeat(300));

            // Act
            const prepared = prepareCampaign(campaignPath, root);

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(
                prepared.problems.join("; "),
                /could not be created: ENAMETOOLONG/,
            );
            assert.equal(existsSync(root), false);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    // Why use multi-statement-act here: the throwing invocation is both the act
    // and its assertion; the second statement reads the cleanup of that same
    // invocation.
    it("removes only its own provisional root when staging throws", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(SKILLS);
        const skill = join(dir, "skills", "otel-helper", "SKILL.md");
        const root = join(dir, "root");
        chmodSync(skill, 0o000);
        try {
            // Act & Assert
            assert.throws(() => prepareCampaign(campaignPath, root), /EACCES/);
            assert.equal(existsSync(root), false);
        } finally {
            chmodSync(skill, 0o644);
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses two plugins that stage to the same destination", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(SKILLS);
        try {
            mkdirSync(join(dir, "plugins", "p"), { recursive: true });
            writeFileSync(join(dir, "plugins", "p", "package.json"), "{}\n");
            patchCampaign(campaignPath, (campaign) => {
                const subjects = campaign.subjects as Array<
                    Record<string, unknown>
                >;
                subjects[0]!.plugins = [
                    { id: "p", path: "plugins/p" },
                    { id: "p", path: "plugins/p" },
                ];
            });

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(prepared.ok, false);
            if (prepared.ok) return;
            assert.match(
                prepared.problems.join("; "),
                /arm skill-only has colliding subject p/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("normalises an instruction that omits its destination to AGENTS.md", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(SKILLS);
        try {
            patchCampaign(campaignPath, (campaign) => {
                const subjects = campaign.subjects as Array<
                    Record<string, unknown>
                >;
                subjects[0]!.instructions = [
                    { id: "house", path: "suite.json", as: "AGENTS.md" },
                ];
            });
            const loaded = loadCampaignBundle(campaignPath);
            assert.equal(loaded.ok, true);
            if (!loaded.ok) return;
            const declared =
                loaded.value.campaign.subjects[0]?.instructions?.[0];
            assert.notEqual(declared, undefined);
            if (declared === undefined) return;
            delete declared.as;

            // Act
            const campaign = normaliseCampaign(loaded.value);

            // Assert
            const instruction = campaign.subjects[0]?.instructions?.[0];
            assert.notEqual(instruction, undefined);
            if (instruction === undefined) return;
            assert.equal(instruction.as, "AGENTS.md");
            assert.match(instruction.path, /\/AGENTS\.md$/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("writes a prompt that already ends with a newline without doubling it", () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(SKILLS);
        try {
            patchSuite(join(dir, "suite.json"), (suite) => {
                const cases = suite.cases as Array<Record<string, unknown>>;
                cases[0]!.prompt = "Instrument it.\n";
            });

            // Act
            const prepared = prepareCampaign(campaignPath, join(dir, "root"));

            // Assert
            assert.equal(
                prepared.ok,
                true,
                prepared.ok ? "" : prepared.problems.join("; "),
            );
            if (!prepared.ok) return;
            assert.equal(
                readFileSync(
                    join(
                        dir,
                        "root",
                        "prepare",
                        "prompts",
                        "positive-instrument.txt",
                    ),
                    "utf8",
                ),
                "Instrument it.\n",
            );
            const testCase = prepared.manifest.cases.find(
                (entry) => entry.caseId === "positive-instrument",
            );
            assert.notEqual(testCase, undefined);
            assert.equal(
                testCase?.promptSha256,
                sha256Bytes(Buffer.from("Instrument it.\n")),
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe("freeze refusals", () => {
    it("reports a missing freeze receipt", () => {
        // Arrange
        const dir = mkdtempSync(join(tmpdir(), "otc-freeze-cov-"));
        try {
            // Act
            const loaded = loadFrozen(dir);

            // Assert
            assert.equal(loaded.ok, false);
            if (loaded.ok) return;
            assert.match(loaded.problem, /is missing/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("reports a freeze receipt that is not an object", () => {
        // Arrange
        const dir = mkdtempSync(join(tmpdir(), "otc-freeze-cov-"));
        try {
            mkdirSync(join(dir, "prepare"), { recursive: true });
            writeFileSync(frozenPath(dir), "[]\n", "utf8");

            // Act
            const loaded = loadFrozen(dir);

            // Assert
            assert.equal(loaded.ok, false);
            if (loaded.ok) return;
            assert.match(loaded.problem, /is not an object/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("reports every missing required freeze field", () => {
        // Arrange
        const dir = mkdtempSync(join(tmpdir(), "otc-freeze-cov-"));
        try {
            mkdirSync(join(dir, "prepare"), { recursive: true });
            writeFileSync(frozenPath(dir), "{}\n", "utf8");

            // Act
            const loaded = loadFrozen(dir);

            // Assert
            assert.equal(loaded.ok, false);
            if (loaded.ok) return;
            assert.match(loaded.problem, /must name name, version/);
            assert.match(loaded.problem, /must name route and model/);
            assert.match(loaded.problem, /not a schemaVersion 1/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("reports a freeze receipt whose identity hash does not match", () => {
        // Arrange
        const made = preparedSkill();
        try {
            const frozen = loadFrozen(made.root);
            assert.equal(frozen.ok, false);
            if (frozen.ok) return;
            assert.match(frozen.problem, /is missing/);
            mkdirSync(join(made.root, "prepare"), { recursive: true });
            writeFileSync(
                frozenPath(made.root),
                `${JSON.stringify({ schemaVersion: 1, kind: "otc-freeze", frozenAt: NOW })}\n`,
                "utf8",
            );

            // Act
            const loaded = loadFrozen(made.root);

            // Assert
            assert.equal(loaded.ok, false);
            if (loaded.ok) return;
            assert.match(loaded.problem, /must be a string|must name/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("reports a freeze receipt whose content hash was changed", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            const record = JSON.parse(
                readFileSync(frozenPath(made.root), "utf8"),
            ) as Record<string, unknown>;
            record.imageId = `sha256:${"f".repeat(64)}`;
            writeFileSync(
                frozenPath(made.root),
                `${JSON.stringify(record, null, 2)}\n`,
                "utf8",
            );

            // Act
            const loaded = loadFrozen(made.root);

            // Assert
            assert.equal(loaded.ok, false);
            if (loaded.ok) return;
            assert.match(loaded.problem, /does not match its content/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses a freeze when the prepared campaign copy is missing", async () => {
        // Arrange
        const made = preparedSkill();
        try {
            rmSync(join(made.root, "prepare", "campaign.json"));

            // Act
            const frozen = await freezeCampaign(
                made.root,
                fakeImage as typeof runCommand,
                () => NOW,
            );

            // Assert
            assert.equal(frozen.ok, false);
            if (frozen.ok) return;
            assert.match(
                frozen.problems.join("; "),
                /missing prepare\/campaign\.json/,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses a freeze when the prepared campaign copy changed", async () => {
        // Arrange
        const made = preparedSkill();
        try {
            writeFileSync(
                join(made.root, "prepare", "campaign.json"),
                "changed\n",
                "utf8",
            );

            // Act
            const frozen = await freezeCampaign(
                made.root,
                fakeImage as typeof runCommand,
                () => NOW,
            );

            // Assert
            assert.equal(frozen.ok, false);
            if (frozen.ok) return;
            assert.match(
                frozen.problems.join("; "),
                /changed prepare\/campaign\.json/,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses an existing freeze with different prepared inputs", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            editManifest(made.root, (manifest) => {
                manifest.campaign.runtime.image = "localhost/other:latest";
            });

            // Act
            const frozen = await freezeCampaign(
                made.root,
                fakeImage as typeof runCommand,
                () => NOW,
            );

            // Assert
            assert.equal(frozen.ok, false);
            if (frozen.ok) return;
            assert.match(
                frozen.problems.join("; "),
                /already frozen with different inputs/,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses an existing freeze receipt that is unreadable", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            writeFileSync(frozenPath(made.root), "{ not json", "utf8");

            // Act
            const frozen = await freezeCampaign(
                made.root,
                fakeImage as typeof runCommand,
                () => NOW,
            );

            // Assert
            assert.equal(frozen.ok, false);
            if (frozen.ok) return;
            assert.match(frozen.problems.join("; "), /frozen\.json/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("reports a freeze receipt that cannot be staged", async () => {
        // Arrange
        const made = preparedSkill();
        try {
            chmodSync(join(made.root, "prepare"), 0o500);

            // Act
            const frozen = await freezeCampaign(
                made.root,
                fakeImage as typeof runCommand,
                () => NOW,
            );

            // Assert
            assert.equal(frozen.ok, false);
            if (frozen.ok) return;
            assert.match(frozen.problems.join("; "), /could not be staged/);
        } finally {
            chmodSync(join(made.root, "prepare"), 0o700);
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("converges on neither receipt when the published target is unreadable", async () => {
        // Arrange
        const made = preparedSkill();
        try {
            symlinkSync("nowhere", frozenPath(made.root));

            // Act
            const frozen = await freezeCampaign(
                made.root,
                fakeImage as typeof runCommand,
                () => NOW,
            );

            // Assert
            assert.equal(frozen.ok, false);
            if (frozen.ok) return;
            assert.match(frozen.problems.join("; "), /not readable|is missing/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses a manifest that records no producing tool", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            editManifest(made.root, (manifest) => {
                delete (manifest as { tool?: unknown }).tool;
            });

            // Act
            const frozen = await freezeCampaign(
                made.root,
                fakeImage as typeof runCommand,
                () => NOW,
            );

            // Assert
            assert.equal(frozen.ok, false);
            if (frozen.ok) return;
            assert.match(frozen.problems.join("; "), /no tool identity/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses a manifest produced by a different tool", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            editManifest(made.root, (manifest) => {
                manifest.tool = { ...toolIdentity(), version: "0.0.0" };
            });

            // Act
            const frozen = await freezeCampaign(
                made.root,
                fakeImage as typeof runCommand,
                () => NOW,
            );

            // Assert
            assert.equal(frozen.ok, false);
            if (frozen.ok) return;
            assert.match(
                frozen.problems.join("; "),
                /different executing tool/,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("reports a prepared manifest that no longer matches the freeze", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            const path = join(made.root, "prepare", "manifest.json");
            const manifest = JSON.parse(readFileSync(path, "utf8")) as Record<
                string,
                unknown
            >;
            manifest.campaignId = "other-campaign";
            writeFileSync(
                path,
                `${JSON.stringify(manifest, null, 2)}\n`,
                "utf8",
            );

            // Act
            const problems = deliveryCheck(made.root);

            // Assert
            assert.match(
                problems.join("; "),
                /prepared manifest does not match the freeze/,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("reports a staged plugin with no package manifest", async () => {
        // Arrange
        const { dir, campaignPath } = fixtureCopy(SKILLS);
        mkdirSync(join(dir, "plugins", "otel-plugin"), { recursive: true });
        writeFileSync(
            join(dir, "plugins", "otel-plugin", "package.json"),
            "{}\n",
            "utf8",
        );
        patchCampaign(campaignPath, (campaign) => {
            const subjects = campaign.subjects as Array<
                Record<string, unknown>
            >;
            subjects[0]!.plugins = [
                { id: "otel-plugin", path: "plugins/otel-plugin" },
            ];
        });
        const made = { dir, root: join(dir, "root") };
        try {
            const prepared = prepareCampaign(campaignPath, made.root);
            assert.equal(prepared.ok, true);
            const frozen = await freezeCampaign(
                made.root,
                fakeImage as typeof runCommand,
                () => NOW,
            );
            assert.equal(frozen.ok, true);
            rmSync(
                join(
                    made.root,
                    "prepare",
                    "subjects",
                    "skill-only",
                    "plugins",
                    "otel-plugin",
                    "package.json",
                ),
            );

            // Act
            const problems = deliveryCheck(made.root);

            // Assert
            assert.match(problems.join("; "), /has no package\.json/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });
});

/** A valid text-only trial capture. */
function skillContainer(
    overrides: Partial<CommandResult> = {},
): (plan: ContainerPlan) => Promise<CommandResult> {
    return async () => ({
        status: 0,
        signal: null,
        stdout: `${textEvent("Done.")}\n`,
        stderr: "",
        timedOut: false,
        error: null,
        ...overrides,
    });
}

/** The loaded prepared manifest, frozen receipt and first slot inputs. */
function firstTrialInputs(root: string) {
    const loaded = loadPreparedManifest(root);
    if (!loaded.ok) throw new Error(loaded.problem);
    const frozen = loadFrozen(root);
    if (!frozen.ok) throw new Error(frozen.problem);
    const slot = loaded.manifest.campaign.schedule.slots[0];
    assert.notEqual(slot, undefined);
    if (slot === undefined) throw new Error("no slot");
    const testCase = loaded.manifest.suite.cases.find(
        (entry) => entry.caseId === slot.caseId,
    );
    assert.notEqual(testCase, undefined);
    if (testCase === undefined) throw new Error("no case");
    const arm = loaded.manifest.subjects.find(
        (entry) => entry.armId === slot.armId,
    );
    assert.notEqual(arm, undefined);
    if (arm === undefined) throw new Error("no arm");
    return {
        manifest: loaded.manifest,
        frozen: frozen.record,
        slot,
        testCase,
        arm,
    };
}

describe("run refusals and cancellation", () => {
    it("refuses a ledger corrupted after the run-level read, before the slot claim", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            mkdirSync(join(made.root, "evidence"), { recursive: true });
            const ledger = join(made.root, "evidence", "ATTEMPTS.jsonl");
            let reads = 0;
            const options = {
                slotIds: ["s1"],
                // The runtime contract accepts an absent signal; the cast keeps
                // the exactOptionalPropertyTypes call shape while the getter
                // still counts the reads that drive the corruption.
                get signal(): AbortSignal {
                    reads += 1;
                    if (reads === 2) {
                        writeFileSync(ledger, "{ not json\n", "utf8");
                    }
                    return undefined as unknown as AbortSignal;
                },
            };

            // Act
            const ran = await runCampaign(made.root, options);

            // Assert
            assert.equal(ran.ok, false);
            assert.deepEqual(ran.refused, ["s1"]);
            assert.match(
                ran.problems.join("; "),
                /attempt ledger is malformed: line 1 is not JSON/,
            );
            assert.equal(
                readClaims(join(made.root, "evidence"), "trial").length,
                0,
            );
            assert.equal(existsSync(trialDirectory(made.root, "s1")), false);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("reports a corrupt prepared manifest before judging the slot selector", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            writeFileSync(
                join(made.root, "prepare", "manifest.json"),
                "{ not json\n",
                "utf8",
            );

            // Act
            const ran = await runCampaign(made.root, { slotIds: ["s1"] });

            // Assert
            assert.equal(ran.ok, false);
            assert.match(
                ran.problems.join("; "),
                /manifest\.json is not a readable manifest/,
            );
            assert.doesNotMatch(ran.problems.join("; "), /unknown slotId/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses to run a prepared campaign with no freeze receipt", async () => {
        // Arrange
        const made = preparedSkill();
        try {
            // Act
            const ran = await runCampaign(made.root, { slotIds: ["s1"] });

            // Assert
            assert.equal(ran.ok, false);
            assert.match(
                ran.problems.join("; "),
                /frozen\.json is missing; run otc freeze/,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("records a timed-out container as a capture problem", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            // Act
            const ran = await runCampaign(
                made.root,
                { slotIds: ["s1"] },
                {
                    runContainer: skillContainer({
                        status: null,
                        signal: "SIGTERM",
                        timedOut: true,
                    }),
                    now: () => NOW,
                },
            );

            // Assert
            assert.equal(ran.ok, false);
            assert.match(ran.problems.join("; "), /container timed out/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("previews a slot selected more than once as inadmissible", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            // Act
            const summary = await runCampaign(made.root, {
                dryRun: true,
                slotIds: ["s1", "s1"],
            });

            // Assert
            assert.equal(summary.preview?.length, 2);
            assert.equal(summary.preview?.[1]?.admissible, false);
            assert.match(
                summary.preview?.[1]?.reason ?? "",
                /selected more than once/,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("previews a slot with no staged arm as inadmissible", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            editManifest(made.root, (manifest) => {
                manifest.subjects = [];
            });

            // Act
            const summary = await runCampaign(made.root, {
                dryRun: true,
                slotIds: ["s1"],
            });

            // Assert
            assert.equal(summary.preview?.[0]?.admissible, false);
            assert.match(
                summary.preview?.[0]?.reason ?? "",
                /no staged case or arm/,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses a plan whose prepared prompt is missing", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            const inputs = firstTrialInputs(made.root);
            rmSync(
                join(
                    made.root,
                    "prepare",
                    "prompts",
                    `${inputs.testCase.caseId}.txt`,
                ),
            );

            // Act
            const planned = planTrial({
                root: made.root,
                ...inputs,
                trialDir: trialDirectory(made.root, inputs.slot.slotId),
            });

            // Assert
            assert.equal(planned.ok, false);
            if (planned.ok) return;
            assert.match(
                planned.problems.join("; "),
                /prompt for .* is missing/,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses a plan whose campaign no longer names the slot arm", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            const inputs = firstTrialInputs(made.root);
            inputs.manifest.campaign.subjects = [];

            // Act
            const planned = planTrial({
                root: made.root,
                ...inputs,
                trialDir: trialDirectory(made.root, inputs.slot.slotId),
            });

            // Assert
            assert.equal(planned.ok, false);
            if (planned.ok) return;
            assert.match(planned.problems.join("; "), /is not in the manifest/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses a plan whose prepared workspace is missing", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            const inputs = firstTrialInputs(made.root);
            rmSync(
                join(
                    made.root,
                    "prepare",
                    "workspaces",
                    inputs.testCase.caseId,
                ),
                { recursive: true, force: true },
            );

            // Act
            const planned = planTrial({
                root: made.root,
                ...inputs,
                trialDir: trialDirectory(made.root, inputs.slot.slotId),
            });

            // Assert
            assert.equal(planned.ok, false);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses a plan whose prepared skill payload is missing", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            const inputs = firstTrialInputs(made.root);
            rmSync(
                join(
                    made.root,
                    "prepare",
                    "subjects",
                    inputs.arm.armId,
                    "skills",
                    "otel-helper",
                ),
                { recursive: true, force: true },
            );

            // Act
            const planned = planTrial({
                root: made.root,
                ...inputs,
                trialDir: trialDirectory(made.root, inputs.slot.slotId),
            });

            // Assert
            assert.equal(planned.ok, false);
            if (planned.ok) return;
            assert.match(planned.problems.join("; "), /skill otel-helper/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("records a container error as a capture problem", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            // Act
            const summary = await runCampaign(
                made.root,
                { slotIds: ["s1"] },
                {
                    runContainer: skillContainer({ error: "adapter exploded" }),
                    now: () => NOW,
                },
            );

            // Assert
            assert.match(
                summary.problems.join("; "),
                /container error: adapter exploded/,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses to replace a workspace answer that is a directory", async () => {
        // Arrange
        const docs = await frozenDocs();
        try {
            // Act
            const ran = await runCampaign(
                docs.root,
                { slotIds: ["useful-write"] },
                {
                    runContainer: docsContainer({
                        prepareAnswerDirectory: true,
                    }),
                    now: () => NOW,
                },
            );

            // Assert
            assert.match(ran.problems.join("; "), /answer\.md is a directory/);
        } finally {
            rmSync(docs.dir, { recursive: true, force: true });
        }
    });

    it("reports a docs case with no prepared primary checker", async () => {
        // Arrange
        const docs = await frozenDocs();
        try {
            editManifest(docs.root, (manifest) => {
                manifest.cases = manifest.cases.filter(
                    (entry) => entry.caseId !== "useful-write",
                );
            });

            // Act
            const ran = await runCampaign(
                docs.root,
                { slotIds: ["useful-write"] },
                { runContainer: docsContainer(), now: () => NOW },
            );

            // Assert
            assert.match(
                ran.problems.join("; "),
                /no prepared primary checker/,
            );
        } finally {
            rmSync(docs.dir, { recursive: true, force: true });
        }
    });

    it("refuses a run whose attempt ledger is malformed", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            mkdirSync(join(made.root, "evidence"), { recursive: true });
            writeFileSync(
                join(made.root, "evidence", "ATTEMPTS.jsonl"),
                "{ not json\n",
                "utf8",
            );

            // Act
            const summary = await runCampaign(made.root, { slotIds: ["s1"] });

            // Assert
            assert.match(summary.problems.join("; "), /malformed/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses admission while the campaign lock is held", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            mkdirSync(join(made.root, "evidence"), { recursive: true });
            writeFileSync(
                join(made.root, "evidence", "ADMISSION.lock"),
                `${JSON.stringify({ pid: 1, token: "held" })}\n`,
                "utf8",
            );

            // Act
            const summary = await runCampaign(made.root, { slotIds: ["s1"] });

            // Assert
            assert.match(summary.problems.join("; "), /admission lock/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("releases the claim and rethrows when planning fails before dispatch", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            mkdirSync(join(made.root, "evidence"), { recursive: true });
            writeFileSync(
                join(made.root, "evidence", "trials"),
                "not a directory\n",
                "utf8",
            );

            // Act & Assert
            await assert.rejects(
                runCampaign(
                    made.root,
                    { slotIds: ["s1"] },
                    { runContainer: skillContainer(), now: () => NOW },
                ),
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("hashes a launch receipt canonically", () => {
        // Arrange
        const launch: LaunchReceipt = {
            schemaVersion: 1,
            campaignId: "campaign",
            slotId: "s1",
            caseId: "case",
            armId: "arm",
            repetitionId: "r0",
            imageId: IMAGE_ID,
            promptSha256: "0".repeat(64),
            configSha256: "1".repeat(64),
            startedAt: NOW,
            argv: ["opencode"],
            envNames: ["HOME"],
        };

        // Act
        const digest = launchSha256(launch);

        // Assert
        assert.equal(digest, sha256Of(launch));
    });

    it("refuses a cancelled slot that never dispatched", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            let reads = 0;
            const signal = {
                get aborted() {
                    reads += 1;
                    return reads >= 3;
                },
            } as AbortSignal;

            // Act
            const summary = await runCampaign(
                made.root,
                { slotIds: ["s1"], signal },
                { runContainer: skillContainer(), now: () => NOW },
            );

            // Assert
            assert.deepEqual(summary.refused, ["s1"]);
            assert.match(
                summary.problems.join("; "),
                /cancelled before dispatch/,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });
});

describe("assessment refusals", () => {
    it("refuses assessment with no frozen receipt", () => {
        // Arrange
        const made = preparedSkill();
        try {
            // Act
            const assessed = assessCampaign(made.root);

            // Assert
            assert.equal(assessed.ok, false);
            assert.match(assessed.problems.join("; "), /is missing/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses assessment with a malformed attempt ledger", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            mkdirSync(join(made.root, "evidence"), { recursive: true });
            writeFileSync(
                join(made.root, "evidence", "ATTEMPTS.jsonl"),
                "{ not json\n",
                "utf8",
            );

            // Act
            const assessed = assessCampaign(made.root);

            // Assert
            assert.equal(assessed.ok, false);
            assert.match(
                assessed.problems.join("; "),
                /attempt ledger is malformed/,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses assessment after prepared delivery drift", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            const prompt = join(
                made.root,
                "prepare",
                "prompts",
                "positive-instrument.txt",
            );
            writeFileSync(
                prompt,
                `${readFileSync(prompt, "utf8")}drift\n`,
                "utf8",
            );

            // Act
            const assessed = assessCampaign(made.root);

            // Assert
            assert.equal(assessed.ok, false);
            assert.match(assessed.problems.join("; "), /delivery check failed/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("reads only object-shaped assessment records", () => {
        // Arrange
        const dir = mkdtempSync(join(tmpdir(), "otc-assess-cov-"));
        try {
            const assessments = join(dir, "evidence", "assessments");
            mkdirSync(assessments, { recursive: true });
            writeFileSync(
                join(assessments, "good.json"),
                `${JSON.stringify({ slotId: "s1" })}\n`,
                "utf8",
            );
            writeFileSync(join(assessments, "bad.json"), "{ not json", "utf8");
            writeFileSync(join(assessments, "scalar.json"), "[]\n", "utf8");

            // Act
            const records = readAssessments(dir);

            // Assert
            assert.deepEqual(records, [{ slotId: "s1" }]);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("reports an assessment that cannot be staged", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            const ran = await runCampaign(
                made.root,
                { slotIds: ["s1"] },
                { runContainer: skillContainer(), now: () => NOW },
            );
            assert.equal(ran.ok, true);
            const directory = join(made.root, "evidence", "assessments");
            mkdirSync(directory, { recursive: true });
            chmodSync(directory, 0o500);

            // Act
            const assessed = assessCampaign(made.root, { now: () => NOW });

            // Assert
            assert.equal(assessed.ok, false);
            assert.match(assessed.problems.join("; "), /could not be staged/);
            chmodSync(directory, 0o700);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("reports an assessment that cannot be published", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            const ran = await runCampaign(
                made.root,
                { slotIds: ["s1"] },
                { runContainer: skillContainer(), now: () => NOW },
            );
            assert.equal(ran.ok, true);
            const directory = join(made.root, "evidence", "assessments");
            mkdirSync(directory, { recursive: true });
            symlinkSync("nowhere", assessmentPath(made.root, "s1"));

            // Act
            const assessed = assessCampaign(made.root, { now: () => NOW });

            // Assert
            assert.equal(assessed.ok, false);
            assert.match(
                assessed.problems.join("; "),
                /could not be published/,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses to overwrite an existing non-assessment record", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            const ran = await runCampaign(
                made.root,
                { slotIds: ["s1"] },
                { runContainer: skillContainer(), now: () => NOW },
            );
            assert.equal(ran.ok, true);
            const directory = join(made.root, "evidence", "assessments");
            mkdirSync(directory, { recursive: true });
            writeFileSync(assessmentPath(made.root, "s1"), "[]\n", "utf8");

            // Act
            const assessed = assessCampaign(made.root, { now: () => NOW });

            // Assert
            assert.equal(assessed.ok, false);
            assert.match(assessed.problems.join("; "), /is not an assessment/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses a slot with more than one assessment ledger binding", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            const ran = await runCampaign(
                made.root,
                { slotIds: ["s1"] },
                { runContainer: skillContainer(), now: () => NOW },
            );
            assert.equal(ran.ok, true);
            for (const at of [NOW, NOW]) {
                appendLedgerEvent(
                    made.root,
                    {
                        event: "assessment",
                        campaignId: "skill-basic-local",
                        slotId: "s1",
                        attemptId: "deterministic-s1",
                        outcome: "pass",
                        validity: "valid",
                        assessmentSha256: "0".repeat(64),
                    },
                    at,
                );
            }

            // Act
            const assessed = assessCampaign(made.root, { now: () => NOW });

            // Assert
            assert.equal(assessed.ok, false);
            assert.match(
                assessed.problems.join("; "),
                /more than one assessment ledger binding/,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("reports a binding that never settles while the lock is held", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            const ran = await runCampaign(
                made.root,
                { slotIds: ["s1"] },
                { runContainer: skillContainer(), now: () => NOW },
            );
            assert.equal(ran.ok, true);
            const directory = join(made.root, "evidence", "assessments");
            mkdirSync(directory, { recursive: true });
            writeFileSync(join(directory, "s1.binding"), "held\n", "utf8");

            // Act
            const assessed = assessCampaign(made.root, { now: () => NOW });

            // Assert
            assert.equal(assessed.ok, false);
            assert.match(
                assessed.problems.join("; "),
                /binding did not settle/,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("settles an already-bound slot while a stale binding lock exists", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            const ran = await runCampaign(
                made.root,
                { slotIds: ["s1"] },
                { runContainer: skillContainer(), now: () => NOW },
            );
            assert.equal(ran.ok, true);
            assert.equal(
                assessCampaign(made.root, { now: () => NOW }).ok,
                true,
            );
            const directory = join(made.root, "evidence", "assessments");
            writeFileSync(join(directory, "s1.binding"), "stale\n", "utf8");

            // Act
            const assessed = assessCampaign(made.root, { now: () => NOW });

            // Assert
            assert.equal(assessed.ok, true);
            assert.equal(assessed.summary.assessed, 1);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("reports a binding lock that cannot be created", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            const ran = await runCampaign(
                made.root,
                { slotIds: ["s1"] },
                { runContainer: skillContainer(), now: () => NOW },
            );
            assert.equal(ran.ok, true);
            assert.equal(
                assessCampaign(made.root, { now: () => NOW }).ok,
                true,
            );
            const ledger = join(made.root, "evidence", "ATTEMPTS.jsonl");
            const kept = readFileSync(ledger, "utf8")
                .split("\n")
                .filter((line) => line !== "")
                .filter((line) => {
                    const event = JSON.parse(line) as Record<string, unknown>;
                    return !(
                        event.event === "assessment" && event.slotId === "s1"
                    );
                })
                .join("\n");
            writeFileSync(ledger, `${kept}\n`, "utf8");
            const directory = join(made.root, "evidence", "assessments");
            chmodSync(directory, 0o500);

            // Act
            const assessed = assessCampaign(made.root, { now: () => NOW });

            // Assert
            assert.equal(assessed.ok, false);
            assert.match(assessed.problems.join("; "), /binding lock failed/);
            chmodSync(directory, 0o700);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("keeps a historical post-close assessment read only", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            const ran = await runCampaign(
                made.root,
                {},
                { runContainer: skillContainer(), now: () => NOW },
            );
            assert.equal(ran.ok, true);
            assert.equal(
                assessCampaign(made.root, { now: () => NOW }).ok,
                true,
            );
            assert.equal(closeCampaign(made.root, () => NOW).ok, true);
            const record = JSON.parse(
                readFileSync(assessmentPath(made.root, "s1"), "utf8"),
            ) as Record<string, unknown>;
            delete record.evaluatorVersion;
            delete record.evidence;
            writeFileSync(
                assessmentPath(made.root, "s1"),
                `${JSON.stringify(record, null, 2)}\n`,
                "utf8",
            );
            const ledger = join(made.root, "evidence", "ATTEMPTS.jsonl");
            const rewritten = readFileSync(ledger, "utf8")
                .split("\n")
                .filter((line) => line !== "")
                .map((line) => {
                    const event = JSON.parse(line) as Record<string, unknown>;
                    if (event.event === "assessment" && event.slotId === "s1") {
                        event.assessmentSha256 = sha256Of(record);
                    }
                    return JSON.stringify(event);
                })
                .join("\n");
            writeFileSync(ledger, `${rewritten}\n`, "utf8");

            // Act
            const assessed = assessCampaign(made.root);

            // Assert
            assert.equal(assessed.ok, true, assessed.problems.join("; "));
            assert.match(
                assessed.skipped.join("; "),
                /historical assessment; read only/,
            );
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("filters read-only post-close assessment by selected slot", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            const ran = await runCampaign(
                made.root,
                {},
                { runContainer: skillContainer(), now: () => NOW },
            );
            assert.equal(ran.ok, true);
            assert.equal(
                assessCampaign(made.root, { now: () => NOW }).ok,
                true,
            );
            assert.equal(closeCampaign(made.root, () => NOW).ok, true);

            // Act
            const assessed = assessCampaign(made.root, { slotIds: ["s2"] });

            // Assert
            assert.equal(assessed.ok, true);
            assert.equal(assessed.summary.assessed, 1);
            assert.deepEqual(assessed.skipped, []);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("reads no assessments when the directory is absent", () => {
        // Arrange
        const dir = mkdtempSync(join(tmpdir(), "otc-assess-"));

        try {
            // Act
            const records = readAssessments(dir);

            // Assert
            assert.deepEqual(records, []);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("never invents prepared workspace identities for a scheduled case the manifest did not stage", async () => {
        // Arrange
        const made = await frozenDocs();
        try {
            editManifest(made.root, (manifest) => {
                manifest.cases = manifest.cases.filter(
                    (entry) => entry.caseId !== "restraint",
                );
            });

            // Act
            const assessed = assessCampaign(made.root, {
                slotIds: ["restraint"],
                now: () => NOW,
            });

            // Assert
            assert.equal(assessed.ok, true, assessed.problems.join("; "));
            assert.equal(assessed.summary.assessed, 0);
            assert.deepEqual(assessed.skipped, [
                "slot restraint has not run; no assessment written",
            ]);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("reports a scheduled slot whose case no longer exists", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            const ran = await runCampaign(
                made.root,
                { slotIds: ["s1"] },
                { runContainer: skillContainer(), now: () => NOW },
            );
            assert.equal(ran.ok, true);
            editManifest(made.root, (manifest) => {
                const slot = manifest.campaign.schedule.slots[0];
                if (slot !== undefined) slot.caseId = "ghost";
            });

            // Act
            const assessed = assessCampaign(made.root, { slotIds: ["s1"] });

            // Assert
            assert.equal(assessed.ok, false);
            assert.match(assessed.problems.join("; "), /has no case ghost/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses assessment admission while the campaign lock is held", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            const ran = await runCampaign(
                made.root,
                { slotIds: ["s1"] },
                { runContainer: skillContainer(), now: () => NOW },
            );
            assert.equal(ran.ok, true);
            writeFileSync(
                join(made.root, "evidence", "ADMISSION.lock"),
                `${JSON.stringify({ pid: 1, token: "held" })}\n`,
                "utf8",
            );

            // Act
            const assessed = assessCampaign(made.root, { now: () => NOW });

            // Assert
            assert.equal(assessed.ok, false);
            assert.match(assessed.problems.join("; "), /admission lock/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses assessment when no prepared manifest exists", () => {
        // Arrange
        const dir = mkdtempSync(join(tmpdir(), "otc-assess-cov-"));
        try {
            // Act
            const assessed = assessCampaign(dir);

            // Assert
            assert.equal(assessed.ok, false);
            assert.match(assessed.problems.join("; "), /is missing/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe("judge refusals and corrupted selections", () => {
    let baseDir = "";
    let assessed = "";
    let judged = "";

    before(async () => {
        const made = await assessedDocs();
        baseDir = made.dir;
        assessed = made.root;
        judged = join(baseDir, "judged");
        cpSync(assessed, judged, { recursive: true });
        const summary = await judgeCampaign(
            judged,
            {},
            { runContainer: docsContainer(), now: () => NOW },
        );
        assert.equal(summary.ok, true, summary.problems.join("; "));
    });

    after(() => {
        rmSync(baseDir, { recursive: true, force: true });
    });

    /** Copy one base root into a fresh disposable root. */
    function copyRoot(base: string): { dir: string; root: string } {
        const dir = mkdtempSync(join(tmpdir(), "otc-judge-cov-"));
        const root = join(dir, "root");
        cpSync(base, root, { recursive: true });
        return { dir, root };
    }

    /**
     * A scripted container that counts dispatches and runs one effect on the
     * first judge dispatch, before delegating.
     */
    function observingContainer(
        effect?: () => void,
        options: Parameters<typeof docsContainer>[0] = {},
    ) {
        const inner = docsContainer(options);
        let dispatches = 0;
        let armed = effect !== undefined;
        return {
            dispatches: () => dispatches,
            runContainer: async (
                plan: ContainerPlan,
            ): Promise<CommandResult> => {
                dispatches += 1;
                if (armed) {
                    armed = false;
                    effect?.();
                }
                return inner(plan);
            },
        };
    }

    /** Create the admission lock an external holder would own. */
    function holdAdmissionLock(root: string): void {
        mkdirSync(join(root, "evidence"), { recursive: true });
        writeFileSync(
            join(root, "evidence", "ADMISSION.lock"),
            "held\n",
            "utf8",
        );
    }

    type DeclaredRecovery = NonNullable<
        PreparedManifest["campaign"]["assessment"]["recovery"]
    >;

    /** Remove the recovery policy, returning the declaration to restore later. */
    function dropRecoveryPolicy(root: string): DeclaredRecovery | undefined {
        const prepared = loadPreparedManifest(root);
        assert.equal(prepared.ok, true);
        if (!prepared.ok) return undefined;
        const recovery = prepared.manifest.campaign.assessment.recovery;
        editManifest(root, (manifest) => {
            delete manifest.campaign.assessment.recovery;
        });
        return recovery;
    }

    /** Restore the recovery policy a first, unrecoverable run removed. */
    function restoreRecoveryPolicy(
        root: string,
        recovery: DeclaredRecovery | undefined,
    ): void {
        if (recovery === undefined) return;
        editManifest(root, (manifest) => {
            manifest.campaign.assessment.recovery = recovery;
        });
    }

    /**
     * Remove one assessed trial artifact and rebind its assessment and ledger
     * binding, so the loss is the only fault the judge can observe.
     */
    function removeBoundEvidence(
        root: string,
        slotId: string,
        fileName: "answer.md" | "primary-check.json",
        field: "answerSha256" | "primarySha256",
    ): void {
        rmSync(join(root, "evidence", "trials", slotId, fileName));
        const recordPath = join(
            root,
            "evidence",
            "assessments",
            `${slotId}.json`,
        );
        const record = JSON.parse(readFileSync(recordPath, "utf8")) as {
            evidence: Record<string, unknown>;
        };
        record.evidence[field] = null;
        writeFileSync(
            recordPath,
            `${JSON.stringify(record, null, 2)}\n`,
            "utf8",
        );
        const assessmentSha256 = sha256Of(record);
        const ledger = join(root, "evidence", "ATTEMPTS.jsonl");
        const lines = readFileSync(ledger, "utf8").split("\n");
        const rewritten = lines.map((line) => {
            if (line.trim() === "") return line;
            const event = JSON.parse(line) as Record<string, unknown>;
            if (event.event === "assessment" && event.slotId === slotId) {
                event.assessmentSha256 = assessmentSha256;
            }
            return JSON.stringify(event);
        });
        writeFileSync(ledger, rewritten.join("\n"), "utf8");
    }

    it("refuses to judge without a prepared manifest", async () => {
        // Arrange
        const dir = mkdtempSync(join(tmpdir(), "otc-judge-cov-"));
        try {
            // Act
            const summary = await judgeCampaign(dir);

            // Assert
            assert.equal(summary.ok, false);
            assert.match(summary.problems.join("; "), /is missing/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses to judge without a frozen receipt", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            rmSync(frozenPath(root));

            // Act
            const summary = await judgeCampaign(root);

            // Assert
            assert.equal(summary.ok, false);
            assert.match(summary.problems.join("; "), /is missing/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses to judge after prepared delivery drift", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            const prompt = join(root, "prepare", "prompts", "useful-write.txt");
            writeFileSync(
                prompt,
                `${readFileSync(prompt, "utf8")}drift\n`,
                "utf8",
            );

            // Act
            const summary = await judgeCampaign(root);

            // Assert
            assert.equal(summary.ok, false);
            assert.match(summary.problems.join("; "), /delivery check failed/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses to judge a malformed attempt ledger", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            const ledger = join(root, "evidence", "ATTEMPTS.jsonl");
            writeFileSync(
                ledger,
                `${readFileSync(ledger, "utf8")}{ not json\n`,
                "utf8",
            );

            // Act
            const summary = await judgeCampaign(root);

            // Assert
            assert.equal(summary.ok, false);
            assert.match(
                summary.problems.join("; "),
                /attempt ledger is malformed/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses to judge a closed campaign", async () => {
        // Arrange
        const { dir, root } = copyRoot(judged);
        try {
            assert.equal(closeCampaign(root, () => NOW).ok, true);

            // Act
            const summary = await judgeCampaign(root);

            // Assert
            assert.equal(summary.ok, false);
            assert.match(summary.problems.join("; "), /campaign is closed/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses to judge with an invalid recovery policy", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            editManifest(root, (manifest) => {
                manifest.campaign.assessment.recovery = {
                    version: 99,
                    eligibleFailureClasses: [],
                    requiresCompletionEvidence: false,
                    maxRecoveriesPerSlot: 0,
                    recoveryCeiling: 0,
                    totalJudgeAttempts: 1,
                    providerRequestLimit: null,
                };
            });

            // Act
            const summary = await judgeCampaign(root);

            // Assert
            assert.equal(summary.ok, false);
            assert.match(summary.problems.join("; "), /recovery|version/i);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses to check a selection for an unknown slot", () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            // Act
            const checked = checkedSelectionForSlot(root, "ghost");

            // Assert
            assert.equal(checked.ok, false);
            if (checked.ok) return;
            assert.match(checked.problems.join("; "), /unknown slotId ghost/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses to check a selection for a non-docs case", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            // Act
            const checked = checkedSelectionForSlot(made.root, "s1");

            // Assert
            assert.equal(checked.ok, false);
            if (checked.ok) return;
            assert.match(checked.problems.join("; "), /has no docs case/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses to build a judge packet without a prepared manifest", () => {
        // Arrange
        const dir = mkdtempSync(join(tmpdir(), "otc-judge-cov-"));
        try {
            // Act
            const built = buildJudgePacketForSlot(dir, "useful-write");

            // Assert
            assert.equal(built.ok, false);
            if (built.ok) return;
            assert.match(built.problems.join("; "), /is missing/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses to build a judge packet for a non-docs slot", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            // Act
            const built = buildJudgePacketForSlot(made.root, "s1");

            // Assert
            assert.equal(built.ok, false);
            if (built.ok) return;
            assert.match(built.problems.join("; "), /has no docs case/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses a judge sandbox plan for a non-docs slot", async () => {
        // Arrange
        const made = await frozenSkill();
        try {
            // Act
            const planned = judgeSandboxPlanForSlot(
                made.root,
                "s1",
                "attempt-001",
            );

            // Assert
            assert.equal(planned.ok, false);
            if (planned.ok) return;
            assert.match(planned.problems.join("; "), /has no docs case/);
        } finally {
            rmSync(made.dir, { recursive: true, force: true });
        }
    });

    it("refuses a judge sandbox plan with no declared judge model", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            editManifest(root, (manifest) => {
                delete manifest.campaign.assessment.judge;
            });

            // Act
            const planned = judgeSandboxPlanForSlot(
                root,
                "useful-write",
                "attempt-001",
                { workDirectory: dir },
            );

            // Assert
            assert.equal(planned.ok, false);
            if (planned.ok) return;
            assert.match(
                planned.problems.join("; "),
                /declares no judge model/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("builds a judge sandbox plan into a caller-owned directory", () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            const work = join(dir, "work");
            mkdirSync(work, { recursive: true });

            // Act
            const planned = judgeSandboxPlanForSlot(
                root,
                "useful-write",
                "attempt-001",
                { workDirectory: work },
            );

            // Assert
            assert.equal(planned.ok, true);
            if (!planned.ok) return;
            assert.equal(planned.plan.argv[0], "opencode");
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a judge dispatch when the judge budget is zero", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            editManifest(root, (manifest) => {
                manifest.campaign.budgets.judgeAttempts = 0;
            });

            // Act
            const summary = await judgeCampaign(
                root,
                { slotIds: ["useful-write"] },
                { runContainer: docsContainer(), now: () => NOW },
            );

            // Assert
            assert.equal(summary.ok, false);
            assert.match(summary.problems.join("; "), /judge budget is zero/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a judge dispatch whose logical attempt already owns a lock", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            const claims = join(root, "evidence", "judge");
            mkdirSync(claims, { recursive: true });
            writeFileSync(
                join(claims, keyLockName("judge", "useful-write/attempt-001")),
                "held\n",
                "utf8",
            );

            // Act
            const summary = await judgeCampaign(
                root,
                { slotIds: ["useful-write"] },
                { runContainer: docsContainer(), now: () => NOW },
            );

            // Assert
            assert.equal(summary.ok, false);
            assert.match(summary.problems.join("; "), /judge budget refused/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses an unusable attempt when no recovery policy is registered", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            editManifest(root, (manifest) => {
                delete manifest.campaign.assessment.recovery;
            });
            const invalid = docsContainer({
                judgeResponses: () => "this is not json",
            });
            const first = await judgeCampaign(
                root,
                { slotIds: ["useful-write"] },
                { runContainer: invalid, now: () => NOW },
            );
            assert.equal(first.ok, false);

            // Act
            const second = await judgeCampaign(
                root,
                { slotIds: ["useful-write"] },
                { runContainer: invalid, now: () => NOW },
            );

            // Assert
            assert.equal(second.ok, false);
            assert.match(
                second.problems.join("; "),
                /no recovery policy is registered/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a dry run with terminal failures and no recovery policy", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            editManifest(root, (manifest) => {
                delete manifest.campaign.assessment.recovery;
            });
            const invalid = docsContainer({
                judgeResponses: () => "this is not json",
            });
            await judgeCampaign(
                root,
                { slotIds: ["useful-write"] },
                { runContainer: invalid, now: () => NOW },
            );

            // Act
            const preview = await judgeCampaign(
                root,
                { slotIds: ["useful-write"], dryRun: true },
                { runContainer: invalid, now: () => NOW },
            );

            // Assert
            assert.equal(preview.ok, false);
            assert.match(preview.problems.join("; "), /terminal|judge attempt/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a docs slot with no prepared case to judge", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            editManifest(root, (manifest) => {
                manifest.cases = manifest.cases.filter(
                    (entry) => entry.caseId !== "useful-write",
                );
            });

            // Act
            const summary = await judgeCampaign(
                root,
                { slotIds: ["useful-write"] },
                { runContainer: docsContainer(), now: () => NOW },
            );

            // Assert
            assert.equal(summary.ok, false);
            assert.match(summary.problems.join("; "), /has no staged case/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a docs slot when the campaign declares no judge model", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            editManifest(root, (manifest) => {
                delete manifest.campaign.assessment.judge;
            });

            // Act
            const summary = await judgeCampaign(
                root,
                { slotIds: ["useful-write"] },
                { runContainer: docsContainer(), now: () => NOW },
            );

            // Assert
            assert.equal(summary.ok, false);
            assert.match(summary.problems.join("; "), /declares no judge/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a selection whose judgement file is missing", () => {
        // Arrange
        const { dir, root } = copyRoot(judged);
        try {
            rmSync(
                join(
                    root,
                    "evidence",
                    "judgements",
                    "useful-write",
                    "attempt-001",
                    "judgement.json",
                ),
            );

            // Act
            const checked = checkedSelectionForSlot(root, "useful-write");

            // Assert
            assert.equal(checked.ok, false);
            if (checked.ok) return;
            assert.match(checked.problems.join("; "), /no readable judgement/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a selection whose judgement is not an object", () => {
        // Arrange
        const { dir, root } = copyRoot(judged);
        try {
            writeFileSync(
                join(
                    root,
                    "evidence",
                    "judgements",
                    "useful-write",
                    "attempt-001",
                    "judgement.json",
                ),
                "[]\n",
                "utf8",
            );

            // Act
            const checked = checkedSelectionForSlot(root, "useful-write");

            // Assert
            assert.equal(checked.ok, false);
            if (checked.ok) return;
            assert.match(checked.problems.join("; "), /no readable judgement/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a selection whose judgement is not a usable verdict", () => {
        // Arrange
        const { dir, root } = copyRoot(judged);
        try {
            const path = join(
                root,
                "evidence",
                "judgements",
                "useful-write",
                "attempt-001",
                "judgement.json",
            );
            const judgement = JSON.parse(readFileSync(path, "utf8")) as Record<
                string,
                unknown
            >;
            judgement.status = "refused";
            writeFileSync(
                path,
                `${JSON.stringify(judgement, null, 2)}\n`,
                "utf8",
            );

            // Act
            const checked = checkedSelectionForSlot(root, "useful-write");

            // Assert
            assert.equal(checked.ok, false);
            if (checked.ok) return;
            assert.match(
                checked.problems.join("; "),
                /does not hold a usable judgement/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a selection whose slot packet is missing", () => {
        // Arrange
        const { dir, root } = copyRoot(judged);
        try {
            rmSync(packetPath(root, "useful-write"));

            // Act
            const checked = checkedSelectionForSlot(root, "useful-write");

            // Assert
            assert.equal(checked.ok, false);
            if (checked.ok) return;
            assert.match(checked.problems.join("; "), /missing or unreadable/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a selection whose attempt packet changed", () => {
        // Arrange
        const { dir, root } = copyRoot(judged);
        try {
            const packet = join(
                root,
                "evidence",
                "judgements",
                "useful-write",
                "attempt-001",
                "packet.md",
            );
            writeFileSync(
                packet,
                `${readFileSync(packet, "utf8")}tampered\n`,
                "utf8",
            );

            // Act
            const checked = checkedSelectionForSlot(root, "useful-write");

            // Assert
            assert.equal(checked.ok, false);
            if (checked.ok) return;
            assert.match(
                checked.problems.join("; "),
                /does not match its registered identity/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a selection whose packet path cannot be read", () => {
        // Arrange
        const { dir, root } = copyRoot(judged);
        try {
            rmSync(packetPath(root, "useful-write"));
            mkdirSync(packetPath(root, "useful-write"));

            // Act
            const checked = checkedSelectionForSlot(root, "useful-write");

            // Assert
            assert.equal(checked.ok, false);
            if (checked.ok) return;
            assert.match(checked.problems.join("; "), /missing or unreadable/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("reports a selection whose packet cannot be rebuilt", () => {
        // Arrange
        const { dir, root } = copyRoot(judged);
        try {
            rmSync(
                join(root, "evidence", "trials", "useful-write", "answer.md"),
            );

            // Act
            const checked = checkedSelectionForSlot(root, "useful-write");

            // Assert
            assert.equal(checked.ok, false);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses an unknown judge slot selector before any dispatch", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            // Act & Assert
            await assert.rejects(
                judgeCampaign(root, { slotIds: ["ghost"] }),
                /unknown slotId ghost/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a selection check without a prepared manifest", () => {
        // Arrange
        const dir = mkdtempSync(join(tmpdir(), "otc-judge-cov-"));
        try {
            // Act
            const checked = checkedSelectionForSlot(dir, "useful-write");

            // Assert
            assert.equal(checked.ok, false);
            if (checked.ok) return;
            assert.match(checked.problems.join("; "), /is missing/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a selection check with an invalid recovery policy", () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            editManifest(root, (manifest) => {
                manifest.campaign.assessment.recovery = {
                    version: 99,
                    eligibleFailureClasses: [],
                    requiresCompletionEvidence: false,
                    maxRecoveriesPerSlot: 0,
                    recoveryCeiling: 0,
                    totalJudgeAttempts: 1,
                    providerRequestLimit: null,
                };
            });

            // Act
            const checked = checkedSelectionForSlot(root, "useful-write");

            // Assert
            assert.equal(checked.ok, false);
            if (checked.ok) return;
            assert.match(checked.problems.join("; "), /recovery|version/i);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a sandbox plan without a prepared manifest", () => {
        // Arrange
        const dir = mkdtempSync(join(tmpdir(), "otc-judge-cov-"));
        try {
            // Act
            const planned = judgeSandboxPlanForSlot(
                dir,
                "useful-write",
                "attempt-001",
                { workDirectory: dir },
            );

            // Assert
            assert.equal(planned.ok, false);
            if (planned.ok) return;
            assert.match(planned.problems.join("; "), /is missing/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a sandbox plan without a frozen receipt", () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            rmSync(frozenPath(root));

            // Act
            const planned = judgeSandboxPlanForSlot(
                root,
                "useful-write",
                "attempt-001",
                { workDirectory: dir },
            );

            // Assert
            assert.equal(planned.ok, false);
            if (planned.ok) return;
            assert.match(planned.problems.join("; "), /is missing/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a sandbox plan whose packet cannot be built", () => {
        // Arrange
        const { dir, root } = copyRoot(judged);
        try {
            rmSync(
                join(root, "evidence", "trials", "useful-write", "answer.md"),
            );

            // Act
            const planned = judgeSandboxPlanForSlot(
                root,
                "useful-write",
                "attempt-001",
                { workDirectory: dir },
            );

            // Assert
            assert.equal(planned.ok, false);
            if (planned.ok) return;
            assert.match(planned.problems.join("; "), /trial answer/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a judge attempt whose directory already exists", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            const held = join(dir, "held-attempt");
            mkdirSync(held, { recursive: true });
            const attempt = join(
                root,
                "evidence",
                "judgements",
                "useful-write",
                "attempt-001",
            );
            mkdirSync(dirname(attempt), { recursive: true });
            symlinkSync(held, attempt);

            // Act
            const summary = await judgeCampaign(
                root,
                { slotIds: ["useful-write"] },
                { runContainer: docsContainer(), now: () => NOW },
            );

            // Assert
            assert.equal(summary.ok, false);
            assert.match(
                summary.problems.join("; "),
                /refusing to overwrite judge attempt/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("rejects attempts that were judged from different packets", () => {
        // Arrange
        const { dir, root } = copyRoot(judged);
        try {
            cpSync(
                join(
                    root,
                    "evidence",
                    "judgements",
                    "useful-write",
                    "attempt-001",
                ),
                join(
                    root,
                    "evidence",
                    "judgements",
                    "useful-write",
                    "attempt-002",
                ),
                { recursive: true },
            );
            const metaPath = join(
                root,
                "evidence",
                "judgements",
                "useful-write",
                "attempt-002",
                "meta.json",
            );
            const meta = JSON.parse(readFileSync(metaPath, "utf8")) as Record<
                string,
                unknown
            >;
            meta.packetSha256 = "0".repeat(64);
            writeFileSync(
                metaPath,
                `${JSON.stringify(meta, null, 2)}\n`,
                "utf8",
            );

            // Act
            const checked = checkedSelectionForSlot(root, "useful-write");

            // Assert
            assert.equal(checked.ok, false);
            if (checked.ok) return;
            assert.match(
                checked.problems.join("; "),
                /judged from different packets/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("rejects a selection that names an unusable attempt", () => {
        // Arrange
        const { dir, root } = copyRoot(judged);
        try {
            const metaPath = join(
                root,
                "evidence",
                "judgements",
                "useful-write",
                "attempt-001",
                "meta.json",
            );
            const meta = JSON.parse(readFileSync(metaPath, "utf8")) as Record<
                string,
                unknown
            >;
            meta.judgementStatus = "judge-error";
            writeFileSync(
                metaPath,
                `${JSON.stringify(meta, null, 2)}\n`,
                "utf8",
            );

            // Act
            const checked = checkedSelectionForSlot(root, "useful-write");

            // Assert
            assert.equal(checked.ok, false);
            if (checked.ok) return;
            assert.match(checked.problems.join("; "), /unusable attempt/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("rejects a selection when no recovery policy is registered", () => {
        // Arrange
        const { dir, root } = copyRoot(judged);
        try {
            editManifest(root, (manifest) => {
                delete manifest.campaign.assessment.recovery;
            });

            // Act
            const checked = checkedSelectionForSlot(root, "useful-write");

            // Assert
            assert.equal(checked.ok, false);
            if (checked.ok) return;
            assert.match(checked.problems.join("; "), /policySha256/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("builds a sandbox plan for a campaign with a provider overlay", () => {
        // Arrange
        const { dir, root } = copyRoot(judged);
        try {
            editManifest(root, (manifest) => {
                manifest.campaign.runtime.provider.overlay = {
                    providers: {},
                };
            });
            const work = join(dir, "work");
            mkdirSync(work, { recursive: true });

            // Act
            const planned = judgeSandboxPlanForSlot(
                root,
                "useful-write",
                "attempt-001",
                { workDirectory: work },
            );

            // Assert
            assert.equal(planned.ok, true);
            if (!planned.ok) return;
            assert.equal(
                planned.plan.envNames?.includes("OPENCODE_CONFIG_CONTENT"),
                true,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("does not reuse a selection whose bytes differ from its evidence", () => {
        // Arrange
        const { dir, root } = copyRoot(judged);
        try {
            writeFileSync(
                selectionPath(root, "useful-write"),
                `${JSON.stringify({ selectedAttemptId: "attempt-001" })}\n`,
                "utf8",
            );

            // Act
            const checked = checkedSelectionForSlot(root, "useful-write");

            // Assert
            assert.equal(checked.ok, false);
            if (checked.ok) return;
            assert.match(checked.problems.join("; "), /selection/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a dispatch when the ledger is poisoned mid-run", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            const ledger = join(root, "evidence", "ATTEMPTS.jsonl");
            const poisoned = observingContainer(
                () => appendFileSync(ledger, "{ not json\n", "utf8"),
                { judgeResponses: () => "this is not json" },
            );

            // Act
            const summary = await judgeCampaign(
                root,
                {},
                { runContainer: poisoned.runContainer, now: () => NOW },
            );

            // Assert
            assert.equal(summary.ok, false);
            const malformed = summary.problems.filter((problem) =>
                /attempt ledger is malformed/.test(problem),
            );
            assert.ok(malformed.length >= 2, summary.problems.join("; "));
            assert.ok(
                malformed.some((problem) =>
                    problem.startsWith("slot useful-write:"),
                ),
                summary.problems.join("; "),
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a dispatch when the campaign closes mid-run", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            const prepared = loadPreparedManifest(root);
            assert.equal(prepared.ok, true);
            if (!prepared.ok) return;
            const closing = observingContainer(
                () => {
                    appendLedgerEvent(
                        root,
                        {
                            event: "close",
                            campaignId: prepared.manifest.campaignId,
                        },
                        NOW,
                    );
                },
                { judgeResponses: () => "this is not json" },
            );

            // Act
            const summary = await judgeCampaign(
                root,
                {},
                { runContainer: closing.runContainer, now: () => NOW },
            );

            // Assert
            assert.equal(summary.ok, false);
            const problems = summary.problems.join("; ");
            assert.match(problems, /campaign is closed/);
            assert.match(problems, /no further judge dispatch/);
            assert.match(problems, /no further recovery dispatch/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses to replace a selection recorded while the dispatch was in flight", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            const inFlight = JSON.stringify({
                selectedAttemptId: "attempt-001",
            });
            const writing = observingContainer(() => {
                writeFileSync(
                    selectionPath(root, "useful-write"),
                    inFlight,
                    "utf8",
                );
            });

            // Act
            const summary = await judgeCampaign(
                root,
                { slotIds: ["useful-write"] },
                { runContainer: writing.runContainer, now: () => NOW },
            );

            // Assert
            assert.equal(summary.ok, false);
            assert.match(
                summary.problems.join("; "),
                /historical selections are immutable/,
            );
            assert.equal(
                readFileSync(selectionPath(root, "useful-write"), "utf8"),
                inFlight,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses terminal publication while the admission lock is held", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            const locking = observingContainer(() => holdAdmissionLock(root));

            // Act
            const summary = await judgeCampaign(
                root,
                { slotIds: ["useful-write"] },
                { runContainer: locking.runContainer, now: () => NOW },
            );

            // Assert
            assert.equal(summary.ok, false);
            const problems = summary.problems.join("; ");
            assert.match(problems, /terminal judge publication was refused/);
            assert.match(problems, /admission lock/);
            assert.equal(
                existsSync(selectionPath(root, "useful-write")),
                false,
            );
            assert.equal(
                readLedger(root).events.filter(
                    (event) => event.event === "judge-attempt",
                ).length,
                0,
            );
            assert.equal(
                readJudgeAttempts(root, "useful-write").filter(
                    (attempt) => attempt.judgementStatus !== "started",
                ).length,
                0,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a recovery claim while the admission lock is held", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            const observed = observingContainer(undefined, {
                judgeResponses: () => "this is not json",
            });
            const recovery = dropRecoveryPolicy(root);
            const first = await judgeCampaign(
                root,
                { slotIds: ["useful-write"] },
                { runContainer: observed.runContainer, now: () => NOW },
            );
            assert.equal(first.ok, false);
            restoreRecoveryPolicy(root, recovery);
            holdAdmissionLock(root);

            // Act
            const second = await judgeCampaign(
                root,
                { slotIds: ["useful-write"] },
                { runContainer: observed.runContainer, now: () => NOW },
            );

            // Assert
            assert.equal(second.ok, false);
            assert.match(second.problems.join("; "), /admission lock/);
            assert.equal(observed.dispatches(), 1);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a recovery budget claim that is already locked", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            const recoveryDir = join(root, "evidence", "recovery");
            mkdirSync(recoveryDir, { recursive: true });
            writeFileSync(
                join(
                    recoveryDir,
                    keyLockName("recovery", "useful-write/attempt-002"),
                ),
                "held\n",
                "utf8",
            );
            const observed = observingContainer(undefined, {
                judgeResponses: () => "this is not json",
            });

            // Act
            const summary = await judgeCampaign(
                root,
                { slotIds: ["useful-write"] },
                { runContainer: observed.runContainer, now: () => NOW },
            );

            // Assert
            assert.equal(summary.ok, false);
            assert.match(
                summary.problems.join("; "),
                /recovery budget refused/,
            );
            assert.equal(observed.dispatches(), 1);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("releases both claims when the recovery attempt directory exists", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            const held = join(dir, "held-attempt");
            mkdirSync(held, { recursive: true });
            const attempt = join(
                root,
                "evidence",
                "judgements",
                "useful-write",
                "attempt-002",
            );
            mkdirSync(dirname(attempt), { recursive: true });
            symlinkSync(held, attempt);
            const invalid = docsContainer({
                judgeResponses: () => "this is not json",
            });

            // Act
            const summary = await judgeCampaign(
                root,
                { slotIds: ["useful-write"] },
                { runContainer: invalid, now: () => NOW },
            );

            // Assert
            assert.equal(summary.ok, false);
            assert.match(
                summary.problems.join("; "),
                /refusing to overwrite judge attempt attempt-002/,
            );
            assert.equal(readClaims(claimsRoot(root), "recovery").length, 0);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a repair while the admission lock is held", async () => {
        // Arrange
        const { dir, root } = copyRoot(judged);
        try {
            rmSync(selectionPath(root, "useful-write"));
            holdAdmissionLock(root);

            // Act
            const summary = await judgeCampaign(
                root,
                { slotIds: ["useful-write"] },
                { runContainer: docsContainer(), now: () => NOW },
            );

            // Assert
            assert.equal(summary.ok, false);
            assert.match(summary.problems.join("; "), /admission lock/);
            assert.equal(
                existsSync(selectionPath(root, "useful-write")),
                false,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a judge packet when the primary check result is missing", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            removeBoundEvidence(
                root,
                "useful-write",
                "primary-check.json",
                "primarySha256",
            );

            // Act
            const summary = await judgeCampaign(
                root,
                { slotIds: ["useful-write"], dryRun: true },
                { runContainer: docsContainer(), now: () => NOW },
            );

            // Assert
            assert.equal(summary.ok, false);
            assert.match(
                summary.problems.join("; "),
                /has no primary-check result to judge/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a judge packet that cannot be rebuilt", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            removeBoundEvidence(root, "restraint", "answer.md", "answerSha256");

            // Act
            const summary = await judgeCampaign(
                root,
                { slotIds: ["restraint"], dryRun: true },
                { runContainer: docsContainer(), now: () => NOW },
            );

            // Assert
            assert.equal(summary.ok, false);
            assert.match(
                summary.problems.join("; "),
                /judge packet for restraint is unavailable/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("refuses a judge sandbox plan with an invalid environment name", () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            editManifest(root, (manifest) => {
                manifest.campaign.runtime.passthroughEnv = ["BAD NAME"];
            });

            // Act
            const planned = judgeSandboxPlanForSlot(
                root,
                "useful-write",
                "attempt-001",
                { workDirectory: dir },
            );

            // Assert
            assert.equal(planned.ok, false);
            if (planned.ok) return;
            assert.match(
                planned.problems.join("; "),
                /not a valid environment name/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("builds a judge sandbox plan in a disposable directory", () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        let disposable = "";
        try {
            // Act
            const planned = judgeSandboxPlanForSlot(
                root,
                "useful-write",
                "attempt-001",
            );

            // Assert
            assert.equal(planned.ok, true);
            if (!planned.ok) return;
            assert.equal(planned.plan.argv[0], "opencode");
            assert.notEqual(planned.plan.envFile, null);
            if (planned.plan.envFile === null) return;
            disposable = dirname(planned.plan.envFile);
            assert.match(basename(disposable), /^otc-judge-plan-/);
        } finally {
            if (disposable !== "") {
                rmSync(disposable, { recursive: true, force: true });
            }
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("reports an unreadable manifest instead of an unknown selector", async () => {
        // Arrange
        const dir = mkdtempSync(join(tmpdir(), "otc-judge-cov-"));
        try {
            mkdirSync(join(dir, "prepare"), { recursive: true });
            writeFileSync(
                join(dir, "prepare", "manifest.json"),
                "{ not json",
                "utf8",
            );

            // Act
            const summary = await judgeCampaign(dir, {
                slotIds: ["useful-write"],
            });

            // Assert
            assert.equal(summary.ok, false);
            assert.match(
                summary.problems.join("; "),
                /is not a readable manifest/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("writes a selection with a null policy hash when no recovery policy is declared", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            editManifest(root, (manifest) => {
                delete manifest.campaign.assessment.recovery;
            });

            // Act
            const summary = await judgeCampaign(
                root,
                { slotIds: ["useful-write"] },
                { runContainer: docsContainer(), now: () => NOW },
            );

            // Assert
            assert.equal(summary.ok, true, summary.problems.join("; "));
            const selection = JSON.parse(
                readFileSync(selectionPath(root, "useful-write"), "utf8"),
            ) as { policySha256: unknown };
            assert.equal(selection.policySha256, null);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("reports an unresolved reservation for a recovery candidate", async () => {
        // Arrange
        const { dir, root } = copyRoot(assessed);
        try {
            const observed = observingContainer(undefined, {
                judgeResponses: () => "this is not json",
            });
            const recovery = dropRecoveryPolicy(root);
            const first = await judgeCampaign(
                root,
                { slotIds: ["useful-write"] },
                { runContainer: observed.runContainer, now: () => NOW },
            );
            assert.equal(first.ok, false);
            restoreRecoveryPolicy(root, recovery);
            const claimed = claimBudget(claimsRoot(root), "judge", 4, {
                stamp: "useful-write",
                attemptId: "probe",
                key: "probe",
                at: NOW,
            });
            assert.equal(claimed.ok, true);

            // Act
            const second = await judgeCampaign(
                root,
                { slotIds: ["useful-write"] },
                { runContainer: observed.runContainer, now: () => NOW },
            );

            // Assert
            assert.equal(second.ok, false);
            assert.match(second.problems.join("; "), /unresolved reservation/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe("run pure slot selector", () => {
    it("refuses an unknown slot selector directly", () => {
        // Arrange
        const loaded = loadCampaignBundle(join(SKILLS, "campaign.json"));
        assert.equal(loaded.ok, true);
        if (!loaded.ok) return;

        // Act & Assert
        assert.throws(
            () => selectedSlots(normaliseCampaign(loaded.value), ["ghost"]),
            /unknown slotId ghost/,
        );
    });
});
