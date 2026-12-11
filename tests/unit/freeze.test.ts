import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
    loadPreparedManifest,
    prepareCampaign,
} from "../../src/campaign/prepare.ts";
import { deliveryCheck, freezeCampaign } from "../../src/campaign/freeze.ts";
import { runCommand, type CommandResult } from "../../src/adapters/process.ts";
import { loadCampaignBundle } from "../../src/contracts/validate.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(HERE, "..", "fixtures", "skill-basic");
const IMAGE_ID = `sha256:${"b".repeat(64)}`;

/** A fake image resolver. */
const fakeImage = async (): Promise<CommandResult> => ({
    status: 0,
    signal: null,
    stdout: "opencode v2.2.6\n",
    stderr: "",
    timedOut: false,
    error: null,
});

/** A fake inspect that still resolves the image identity. */
const fakeRun = async (
    _command: string,
    args: readonly string[],
): Promise<CommandResult> => {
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
    return fakeImage();
};

/** Copy the fixture into a disposable directory. */
function fixture(): { dir: string; campaignPath: string } {
    const dir = mkdtempSync(join(tmpdir(), "otc-freeze-"));
    cpSync(FIXTURE, dir, { recursive: true });
    return { dir, campaignPath: join(dir, "campaign.json") };
}

/** Prepare and freeze a fixture campaign. */
async function frozenFixture(): Promise<{ dir: string; root: string }> {
    const { dir, campaignPath } = fixture();
    const root = join(dir, "root");
    const prepared = prepareCampaign(campaignPath, root);
    assert.equal(
        prepared.ok,
        true,
        prepared.ok ? "" : prepared.problems.join("; "),
    );
    const frozen = await freezeCampaign(root, fakeRun as typeof runCommand);
    assert.equal(frozen.ok, true, frozen.ok ? "" : frozen.problems.join("; "));
    return { dir, root };
}

describe("freeze and isolation", () => {
    it("records a declared suite hash and refuses drift", () => {
        // Arrange
        const { dir, campaignPath } = fixture();
        const campaign = JSON.parse(
            readFileSync(campaignPath, "utf8"),
        ) as Record<string, unknown>;
        const suite = campaign.suite as Record<string, unknown>;
        suite.sha256 = "0".repeat(64);
        writeFileSync(
            campaignPath,
            `${JSON.stringify(campaign, null, 2)}\n`,
            "utf8",
        );
        // Act
        const loaded = loadCampaignBundle(campaignPath);
        // Assert
        assert.equal(loaded.ok, false);
        assert.ok(
            loaded.ok
                ? false
                : loaded.problems.some((problem) =>
                      problem.includes("sha256 mismatch"),
                  ),
        );
        rmSync(dir, { recursive: true, force: true });
    });

    it("refuses a symlink that escapes the subject root", () => {
        // Arrange
        const { dir, campaignPath } = fixture();
        symlinkSync(
            "/etc/passwd",
            join(dir, "skills", "otel-helper", "escape"),
        );
        // Act
        const prepared = prepareCampaign(campaignPath, join(dir, "root"));
        // Assert
        assert.equal(prepared.ok, false);
        assert.ok(
            prepared.ok
                ? false
                : prepared.problems.some((problem) =>
                      problem.includes("escapes"),
                  ),
        );
        rmSync(dir, { recursive: true, force: true });
    });

    it("refuses a changed staged subject before freeze", async () => {
        // Arrange
        const { dir, root } = await frozenFixture();
        const skill = join(
            root,
            "prepare",
            "subjects",
            "skill-only",
            "skills",
            "otel-helper",
            "SKILL.md",
        );
        writeFileSync(skill, "changed", "utf8");
        // Act
        const frozen = await freezeCampaign(root, fakeRun as typeof runCommand);
        // Assert
        assert.equal(frozen.ok, false);
        assert.ok(
            frozen.ok
                ? false
                : frozen.problems.some((problem) =>
                      problem.includes("does not match"),
                  ),
        );
        rmSync(dir, { recursive: true, force: true });
    });

    it("refuses a changed subject at delivery check", async () => {
        // Arrange
        const { dir, root } = await frozenFixture();
        const skill = join(
            root,
            "prepare",
            "subjects",
            "skill-only",
            "skills",
            "otel-helper",
            "SKILL.md",
        );
        writeFileSync(skill, "changed", "utf8");
        // Act
        const problems = deliveryCheck(root);
        // Assert
        assert.ok(problems.some((problem) => problem.includes("changed")));
        rmSync(dir, { recursive: true, force: true });
    });

    it("detects an added staged file", async () => {
        // Arrange
        const { dir, root } = await frozenFixture();
        mkdirSync(join(root, "prepare", "subjects", "skill-only", "extra"), {
            recursive: true,
        });
        writeFileSync(
            join(
                root,
                "prepare",
                "subjects",
                "skill-only",
                "extra",
                "file.txt",
            ),
            "x",
            "utf8",
        );
        // Act
        const problems = deliveryCheck(root);
        // Assert
        assert.ok(problems.some((problem) => problem.includes("added")));
        rmSync(dir, { recursive: true, force: true });
    });

    it("refuses freeze when the image cannot be inspected, publishing nothing", async () => {
        // Arrange
        const { dir, campaignPath } = fixture();
        const root = join(dir, "root");
        assert.equal(prepareCampaign(campaignPath, root).ok, true);
        const failing = async (): Promise<CommandResult> => ({
            status: 1,
            signal: null,
            stdout: "",
            stderr: "no such image\n",
            timedOut: false,
            error: null,
        });

        // Act
        const frozen = await freezeCampaign(
            root,
            failing as typeof runCommand,
            () => "2026-11-20T00:00:00.000Z",
        );

        // Assert
        assert.equal(frozen.ok, false);
        assert.match(
            frozen.ok ? "" : frozen.problems.join("; "),
            /cannot inspect image/,
        );
        assert.equal(existsSync(join(root, "prepare", "frozen.json")), false);
        rmSync(dir, { recursive: true, force: true });
    });

    it("reports a missing freeze receipt at delivery check", () => {
        // Arrange
        const { dir, campaignPath } = fixture();
        const root = join(dir, "root");
        assert.equal(prepareCampaign(campaignPath, root).ok, true);

        // Act
        const problems = deliveryCheck(root);

        // Assert
        assert.ok(
            problems.some((problem) =>
                /frozen\.json is missing; run otc freeze/.test(problem),
            ),
            problems.join("; "),
        );
        rmSync(dir, { recursive: true, force: true });
    });

    it("reports a missing prepared manifest at delivery check", async () => {
        // Arrange
        const { dir, root } = await frozenFixture();
        rmSync(join(root, "prepare", "manifest.json"));

        // Act
        const problems = deliveryCheck(root);

        // Assert
        assert.ok(
            problems.some((problem) =>
                /manifest\.json is missing; run otc prepare/.test(problem),
            ),
            problems.join("; "),
        );
        rmSync(dir, { recursive: true, force: true });
    });

    it("reports a plugin's package manifest only when it is missing", async () => {
        // Arrange
        const { dir, campaignPath } = fixture();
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
        const campaign = JSON.parse(
            readFileSync(campaignPath, "utf8"),
        ) as Record<string, unknown>;
        const subjects = campaign.subjects as Array<Record<string, unknown>>;
        subjects[0]!.plugins = [
            { id: "otel-plugin", path: "plugins/otel-plugin" },
        ];
        writeFileSync(
            campaignPath,
            `${JSON.stringify(campaign, null, 2)}\n`,
            "utf8",
        );
        const root = join(dir, "root");
        assert.equal(prepareCampaign(campaignPath, root).ok, true);
        const frozen = await freezeCampaign(root, fakeRun as typeof runCommand);
        assert.equal(
            frozen.ok,
            true,
            frozen.ok ? "" : frozen.problems.join("; "),
        );
        const loaded = loadPreparedManifest(root);
        assert.equal(loaded.ok, true);
        if (!loaded.ok) return;
        const plugin = loaded.manifest.subjects[0]?.plugins[0];
        assert.ok(plugin !== undefined);

        // Act & Assert — present
        assert.equal(
            deliveryCheck(root).some((problem) =>
                problem.includes("has no package.json"),
            ),
            false,
        );

        // Arrange — remove the plugin manifest
        rmSync(join(root, "prepare", plugin.path, "package.json"));

        // Act
        const problems = deliveryCheck(root);

        // Assert
        assert.ok(
            problems.some((problem) => problem.includes("has no package.json")),
            problems.join("; "),
        );
        rmSync(dir, { recursive: true, force: true });
    });

    it("refuses to prepare over an existing root", () => {
        // Arrange
        const { dir, campaignPath } = fixture();
        mkdirSync(join(dir, "root"));
        // Act
        const prepared = prepareCampaign(campaignPath, join(dir, "root"));
        // Assert
        assert.equal(prepared.ok, false);
        assert.ok(
            prepared.ok
                ? false
                : prepared.problems.some((problem) =>
                      problem.includes("fresh root"),
                  ),
        );
        rmSync(dir, { recursive: true, force: true });
    });
});
