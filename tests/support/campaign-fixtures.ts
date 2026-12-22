/**
 * Campaign CLI fixtures shared by the lifecycle tests.
 *
 * These helpers prepare, freeze and invoke a campaign through the real CLI
 * entry. They live here rather than in one test file so the signal-handler test
 * can sit in its own file: that test emits `SIGINT` into the test process, and
 * the mutation audit's runner installs its own signal handler, which crashes on
 * a signal emitted without a number. One file, one runner-incompatible test.
 */
import { cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { freezeCampaign } from "../../src/campaign/freeze.ts";
import {
    prepareCampaign,
    type PreparedManifest,
} from "../../src/campaign/prepare.ts";
import { main } from "../../src/cli/otc.ts";
import type { CommandResult } from "../../src/adapters/command.ts";

export const HERE = dirname(fileURLToPath(import.meta.url));

/** The docs campaign fixture directory. */
export const DOCS = join(HERE, "..", "fixtures", "docs-campaign");

/** The minimal skills campaign fixture directory. */
export const SKILLS = join(HERE, "..", "fixtures", "skill-basic");

/** A stand-in image id for the fake resolver. */
export const IMAGE_ID = `sha256:${"c".repeat(64)}`;

/** A fixed timestamp for deterministic freeze records. */
// Why use adapter-surface here: test support helper stays colocated with the fixture builder it serves.
export const AT = (): string => "2026-01-01T00:00:00.000Z";

/** A temporary directory. */
export function workDir(prefix: string): string {
    return mkdtempSync(join(tmpdir(), prefix));
}

/** A fake image resolver that never reaches Podman. */
// Why use adapter-surface here: test support helper stays colocated with the fixture builder it serves.
export const fakeImage = async (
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
export function preparedFixture(source: string): {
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
export async function frozenFixture(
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
        fakeImage as typeof import("../../src/adapters/command.ts").runCommand,
        AT,
    );
    if (!frozen.ok) throw new Error(frozen.problems.join("; "));
    return { dir, root };
}

/** Run one CLI invocation in-process while capturing both streams. */
export async function invoke(argv: readonly string[]): Promise<{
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
