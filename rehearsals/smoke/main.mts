/**
 * Core real-container smoke suite (S01-S13).
 *
 * Runs the installed tarball's CLI and shipped adapters against a fresh image
 * built from the packaged Containerfile. A loopback scripted provider serves
 * every model turn; no real credential is read and no paid request is made.
 *
 * This command is deliberately separate from `npm test`: ordinary tests stay
 * hermetic, while this one requires rootless Podman.
 */
import assert from "node:assert/strict";
import {
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { spawn } from "node:child_process";
import { connect } from "node:net";
import { join } from "node:path";
import { startProvider, type ScriptedResponse } from "../provider.mts";
import {
    FIXTURES,
    REPO,
    fileSha256,
    runAsync,
    filesUnder,
    reservePort,
    installConsumer,
    installedModule,
    must,
    pack,
    parseProbe,
    readJson,
    remove,
    run,
    createScratchDirectory,
    createStagedPackage,
    createUniqueTag,
    writeCampaign,
    writeDocsCampaign,
    type ChildResult,
} from "./support.mts";

/** One recorded case result. */
interface CaseResult {
    id: string;
    name: string;
    ok: boolean;
    detail: string;
}

const results: CaseResult[] = [];
const ownedContainers: string[] = [];
const retain = process.env.OTC_SMOKE_RETAIN === "1";
const work = createScratchDirectory();
const receipt: Record<string, unknown> = {
    suite: "otc-smoke",
    startedAt: new Date().toISOString(),
};

/** The two recorded case outcomes. */
type CaseLabel = "PASS" | "FAIL";

/** Record one case outcome. */
function record(
    id: string,
    name: string,
    label: CaseLabel,
    detail: string,
): void {
    results.push({ id, name, ok: label === "PASS", detail });
    console.log(`${label} ${id} ${name}: ${detail}`);
}

/** Run one CLI command asynchronously so a scripted provider can serve it. */
function otc(
    env: NodeJS.ProcessEnv,
    binary: string,
    args: readonly string[],
    cwd: string,
): Promise<ChildResult> {
    return runAsync(binary, args, { cwd, env, timeoutMs: 300_000 });
}

/** Require a CLI success and return its output. */
async function otcMust(
    env: NodeJS.ProcessEnv,
    binary: string,
    args: readonly string[],
    cwd: string,
): Promise<ChildResult> {
    const result = await otc(env, binary, args, cwd);
    if (result.status !== 0) {
        throw new Error(
            `otc ${args.join(" ")} failed: ${result.stderr.trim() || result.stdout.trim()}`,
        );
    }
    return result;
}

/** The isolated environment for the installed CLI. */
function cliEnv(home: string, containerData: string): NodeJS.ProcessEnv {
    return {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        HOME: home,
        XDG_CONFIG_HOME: join(home, ".config"),
        // Podman rootless keeps its image store under XDG_DATA_HOME. The CLI
        // child and this suite therefore share one suite-owned store, isolated
        // from the host's, so the built image is visible without touching the
        // operator's container storage.
        XDG_DATA_HOME: containerData,
        XDG_CACHE_HOME: join(home, ".cache"),
        XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR ?? "",
        DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS ?? "",
        ZAI_API_KEY: "smoke-dummy-not-a-real-key",
        LANG: "C.UTF-8",
        TERM: "dumb",
        OTC_PRINT_LOGS: process.env.OTC_SMOKE_LOGS === "1" ? "1" : "0",
    };
}

/** A one-shot provider plan. */
async function provider(
    plan: readonly ScriptedResponse[],
    repeatLast = false,
): Promise<Awaited<ReturnType<typeof startProvider>>> {
    return startProvider(0, plan, { repeatLast });
}

/** Probe script: trial filesystem/identity policy. */
const FS_PROBE = String.raw`
import { writeFileSync, readFileSync } from "node:fs";
import { connect } from "node:net";
const out = { uid: process.getuid?.(), gid: process.getgid?.(), writes: {}, caps: null, noNewPrivs: null };
for (const [name, path] of [["workspace", "/workspace/probe-write.txt"], ["tmp", "/tmp/probe-write.txt"], ["subjects", "/subjects/probe-write.txt"], ["config", "/config-home/probe-write.txt"], ["root", "/probe-write.txt"]]) {
  try { writeFileSync(path, "x"); out.writes[name] = "ok"; } catch (error) { out.writes[name] = "denied"; }
}
try { out.caps = readFileSync("/proc/self/status", "utf8").split("\n").find((line) => line.startsWith("CapEff:"))?.split(":")[1]?.trim(); } catch {}
try { out.noNewPrivs = readFileSync("/proc/self/status", "utf8").split("\n").find((line) => line.startsWith("NoNewPrivs:"))?.split(":")[1]?.trim(); } catch {}
console.log(JSON.stringify(out));
`;

/** Probe script: host isolation with a control mount. */
const HOST_PROBE = `
import { readFileSync } from "node:fs";
const out = {};
for (const [name, path] of [["hostSentinel", process.env.HOST_SENTINEL ?? ""], ["mountedSentinel", "/control/sentinel.txt"]]) {
  try { out[name] = readFileSync(path, "utf8").trim(); } catch { out[name] = "denied"; }
}
console.log(JSON.stringify(out));
`;

/** Probe script: connect attempts to a host listener. */
const NET_PROBE = `
import { connect } from "node:net";
const port = Number(process.env.PROBE_PORT);
const hosts = ["127.0.0.1"];
const results = {};
for (const host of hosts) {
  results[host] = await new Promise((resolve) => {
    const socket = connect({ host, port });
    const timer = setTimeout(() => { socket.destroy(); resolve("timeout"); }, 1200);
    socket.on("connect", () => { clearTimeout(timer); socket.destroy(); resolve("connected"); });
    socket.on("error", () => { clearTimeout(timer); resolve("refused"); });
  });
}
console.log(JSON.stringify(results));
`;

/** Probe script: judge boundary. */
const JUDGE_PROBE = `
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
const out = {
  packetReadable: (() => { try { return readFileSync("/judge/packet.md", "utf8").length > 0; } catch { return false; } })(),
  workWritable: (() => { try { writeFileSync("/judge/work/probe.txt", "x"); return true; } catch { return false; } })(),
  configWritable: (() => { try { writeFileSync("/config-home/probe.txt", "x"); return true; } catch { return false; } })(),
  packetWritable: (() => { try { writeFileSync("/judge/packet.md", "x"); return true; } catch { return false; } })(),
  subjectsVisible: (() => { try { readdirSync("/subjects"); return true; } catch { return false; } })(),
  evidenceVisible: (() => { try { readdirSync("/evidence"); return true; } catch { return false; } })(),
  journalKeyPresent: process.env.DOCS_OPERATION_JOURNAL_KEY !== undefined,
};
console.log(JSON.stringify(out));
`;

/** Run one probe in a real container using a production plan. */
async function probe(
    runContainer: (plan: unknown) => Promise<unknown>,
    plan: Record<string, unknown>,
    containerPath: string,
    extra: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
    const containerPlan = {
        ...plan,
        ...extra,
        argv: ["node", containerPath],
    };
    const result = (await runContainer(containerPlan)) as {
        status: number | null;
        stdout: string;
        stderr: string;
        error: string | null;
        timedOut: boolean;
    };
    if (result.status !== 0) {
        throw new Error(
            `probe failed (${String(result.status)}): ${result.stderr || result.error || ""}`,
        );
    }
    return parseProbe(result.stdout);
}

/** Run one case, recording its outcome and never aborting the suite. */
const wanted = process.env.OTC_SMOKE_CASES?.split(",").map((id) => id.trim());

/** Run one case only when the optional selector includes it. */
async function testCase(
    id: string,
    name: string,
    body: () => Promise<string> | string,
): Promise<void> {
    if (wanted !== undefined && !wanted.includes(id)) return;
    console.log(`START ${id}`);
    try {
        record(
            id,
            name,
            "PASS",
            await Promise.race([
                body(),
                new Promise<string>((_, reject) =>
                    setTimeout(
                        () => reject(new Error("case exceeded its 180s bound")),
                        180_000,
                    ),
                ),
            ]),
        );
    } catch (error) {
        record(
            id,
            name,
            "FAIL",
            error instanceof Error ? error.message : String(error),
        );
    }
}

// ---------------------------------------------------------------------------
// Shared setup: pack, install, build one image.
// ---------------------------------------------------------------------------

let binary = "";
let consumer = "";
let env: NodeJS.ProcessEnv = {};
let imageTag = "";
let imageId = "";
const opencodeVersion = "2.2.6";
let installed: {
    buildImage: (options: {
        tag: string;
        nodeBase: string;
        opencodeVersion: string;
    }) => Promise<{ status: number | null; stderr: string }>;
    resolveImage: (
        image: string,
        version: string,
    ) => Promise<
        | { ok: true; image: { imageId: string; opencodeVersion: string } }
        | { ok: false; problem: string }
    >;
    runContainer: (plan: unknown) => Promise<unknown>;
    containerArgv: (plan: unknown) => string[];
    planTrial: (options: Record<string, unknown>) => {
        ok: boolean;
        problems?: string[];
        plan?: Record<string, unknown>;
    };
    loadPreparedManifest: (root: string) => {
        ok: boolean;
        manifest?: PreparedManifest;
    };
    loadFrozen: (root: string) => {
        ok: boolean;
        record?: { imageId: string; tool: Record<string, unknown> };
    };
    decodeTrail: (text: string) => {
        calls: Array<{ tool: string; output: string }>;
    };
    readContainedFile: (
        root: string,
        path: string,
    ) => { ok: boolean; problem?: string };
    readPrimaryCheck: (
        trialDir: string,
    ) => { status: string; exit: number | null; stdout: string } | null;
    assessCampaign: (
        root: string,
        options?: Record<string, unknown>,
    ) => {
        ok: boolean;
        summary: Record<string, number>;
        problems: string[];
        skipped: string[];
    };
    closeCampaign: (root: string) => { ok: boolean; problems?: string[] };
    statusOf: (root: string) => {
        state: string;
        problems: string[];
        counts: Record<string, number>;
    };
    analyseCampaign: (
        root: string,
        out: string,
    ) => { ok: boolean; problems?: string[] };
    judgeSandboxPlanForSlot: (
        root: string,
        slotId: string,
        attemptId: string,
        options?: { workDirectory?: string },
    ) => { ok: boolean; plan?: Record<string, unknown>; problems?: string[] };
};
interface PreparedManifest {
    campaignId: string;
    campaign: {
        schedule: { slots: Array<{ slotId: string; caseId: string }> };
    };
    suite: { cases: Array<{ caseId: string }> };
    subjects: Array<{ armId: string }>;
}

async function setup(): Promise<void> {
    const stage = createStagedPackage();
    const tarball = pack(stage, join(work, "tarball"));
    const installedConsumer = installConsumer(tarball.tarball, work);
    binary = installedConsumer.binary;
    consumer = installedConsumer.consumer;
    const containerData =
        process.env.OTC_SMOKE_CONTAINER_DATA ?? join(work, "container-data");
    mkdirSync(containerData, { recursive: true });
    process.env.XDG_DATA_HOME = containerData;
    env = cliEnv(join(work, "home"), containerData);
    imageTag = createUniqueTag("image");

    const adapters = await installedModule<typeof installed>(
        consumer,
        "adapters/podman/image.js",
    );
    const runtime = await installedModule<typeof installed>(
        consumer,
        "adapters/podman/container.js",
    );
    const runModule = await installedModule<typeof installed>(
        consumer,
        "campaign/run.js",
    );
    const prepareModule = await installedModule<typeof installed>(
        consumer,
        "campaign/prepare.js",
    );
    const freezeModule = await installedModule<typeof installed>(
        consumer,
        "campaign/freeze.js",
    );
    const eventsModule = await installedModule<typeof installed>(
        consumer,
        "adapters/opencode/events.js",
    );
    const containmentModule = await installedModule<typeof installed>(
        consumer,
        "evidence/containment.js",
    );
    const primaryModule = await installedModule<typeof installed>(
        consumer,
        "campaign/primary.js",
    );
    const assessModule = await installedModule<typeof installed>(
        consumer,
        "campaign/assess.js",
    );
    const closeModule = await installedModule<typeof installed>(
        consumer,
        "campaign/close.js",
    );
    const statusModule = await installedModule<typeof installed>(
        consumer,
        "campaign/status.js",
    );
    const reportingModule = await installedModule<typeof installed>(
        consumer,
        "reporting/report.js",
    );
    const judgeModule = await installedModule<typeof installed>(
        consumer,
        "campaign/judge.js",
    );
    installed = {
        buildImage: adapters.buildImage,
        resolveImage: adapters.resolveImage,
        runContainer: runtime.runContainer,
        containerArgv: runtime.containerArgv,
        planTrial: runModule.planTrial,
        loadPreparedManifest: prepareModule.loadPreparedManifest,
        loadFrozen: freezeModule.loadFrozen,
        decodeTrail: eventsModule.decodeTrail,
        readContainedFile: containmentModule.readContainedFile,
        readPrimaryCheck: primaryModule.readPrimaryCheck,
        assessCampaign: assessModule.assessCampaign,
        closeCampaign: closeModule.closeCampaign,
        statusOf: statusModule.statusOf,
        analyseCampaign: reportingModule.analyseCampaign,
        judgeSandboxPlanForSlot: judgeModule.judgeSandboxPlanForSlot,
    };

    receipt.sourceSha = must("git", ["rev-parse", "HEAD"], {
        cwd: REPO,
    }).stdout.trim();
    receipt.workingTree = must("git", ["status", "--porcelain"], {
        cwd: REPO,
    }).stdout.trim();
    receipt.tarballSha256 = tarball.sha256;
    receipt.packageVersion = tarball.version;
    receipt.consumer = consumer;
    receipt.node = process.version;
    receipt.podman = must("podman", ["--version"]).stdout.trim();

    const nodeBase =
        process.env.OTC_SMOKE_NODE_BASE ??
        "docker.io/library/node:26.13.0-slim";
    const reusable = process.env.OTC_SMOKE_IMAGE;
    if (reusable !== undefined && reusable !== "") {
        imageTag = reusable;
        receipt.imageReused = true;
    } else {
        const built = await installed.buildImage({
            tag: imageTag,
            nodeBase,
            opencodeVersion,
        });
        if (built.status !== 0) {
            throw new Error(`image build failed: ${built.stderr.trim()}`);
        }
    }
    const resolved = await installed.resolveImage(imageTag, opencodeVersion);
    if (!resolved.ok)
        throw new Error(`image resolve failed: ${resolved.problem}`);
    imageId = resolved.image.imageId;
    receipt.imageTag = imageTag;
    receipt.imageId = imageId;
    receipt.opencodeVersion = resolved.image.opencodeVersion;
    receipt.nodeBase = nodeBase;
    receipt.containerfileSha256 = fileSha256(
        join(REPO, "container", "Containerfile"),
    );
}

// ---------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------

async function s01(): Promise<string> {
    const help = await otcMust(env, binary, ["--help"], work);
    assert.ok(
        /otc — an isolated test sandbox/.test(help.stdout),
        "help output changed",
    );
    const version = await otcMust(env, binary, ["--version"], work);
    assert.ok(
        version.stdout.trim() === receipt.packageVersion,
        "installed version differs",
    );
    assert.ok(
        imageId.startsWith("sha256:"),
        "image did not resolve to an immutable id",
    );
    return `installed ${String(receipt.packageVersion)} in a spaced path; image ${imageId.slice(0, 19)}… (${opencodeVersion})`;
}

let skillsRoot = "";
let docsRoot = "";
let providerUsed = 0;

async function s02(): Promise<string> {
    const live = await provider(
        [
            { kind: "tool", tool: "otc_probe", args: { label: "smoke" } },
            { kind: "text", content: "OTC_SCRIPTED_FINAL" },
        ],
        false,
    );
    const directory = join(work, "s02");
    const campaign = writeCampaign({
        directory,
        image: imageTag,
        opencodeVersion,
        baseUrl: `http://127.0.0.1:${live.port}/v1`,
        timeoutMs: 60_000,
    });
    skillsRoot = join(directory, "root");
    await otcMust(
        env,
        binary,
        ["prepare", "--campaign", campaign, "--root", skillsRoot],
        directory,
    );
    await otcMust(env, binary, ["freeze", "--root", skillsRoot], directory);
    await otcMust(env, binary, ["run", "--root", skillsRoot], directory);
    providerUsed += live.chatCount();

    const trial = join(skillsRoot, "evidence", "trials", "smoke-slot");
    const offered = live.requests
        .filter((request) => request.path.includes("chat/completions"))
        .flatMap((request) => {
            const entries = request.body.tools;
            return Array.isArray(entries)
                ? entries.map(
                      (entry) =>
                          (entry as { function?: { name?: string } }).function
                              ?.name ?? "unknown",
                  )
                : [];
        });
    assert.ok(
        offered.includes("otc_probe"),
        `the plugin tool was not offered to the model (${offered.join(", ")})`,
    );
    const tools = readFileSync(join(trial, "tools.jsonl"), "utf8");
    const calls = installed.decodeTrail(
        readFileSync(join(trial, "events.jsonl"), "utf8"),
    ).calls;
    const probeCall = calls.find((call) => call.tool === "otc_probe");
    assert.ok(
        probeCall !== undefined,
        "the scripted tool call was not decoded",
    );
    assert.ok(
        (probeCall?.output ?? "").includes(
            "OTC_PLUGIN_TOOL_OK:OTC_PLUGIN_OPTIONS_OK:smoke",
        ),
        "the plugin did not receive its options or the tool result was lost",
    );
    assert.ok(
        tools.includes("OTC_PLUGIN_TOOL_OK"),
        "tool output is absent from tools.jsonl",
    );
    const requestText = JSON.stringify(live.requests);
    assert.ok(
        requestText.includes("OTC_SMOKE_INSTRUCTION_SENTINEL"),
        "the intended instruction fixture did not reach the provider",
    );
    await live.close();
    return `real plugin tool dispatched with options; ${live.chatCount()} scripted chat request(s)`;
}

function s03(): string {
    const assessed = installed.assessCampaign(skillsRoot, {
        now: () => "2026-11-17T00:00:00.000Z",
    });
    assert.ok(assessed.ok, assessed.problems.join("; "));
    assert.ok(assessed.summary.assessed === 1, "the slot was not assessed");
    assert.ok(
        assessed.summary.pass === 1,
        `the ordinary lifecycle did not pass (${JSON.stringify(assessed.summary)})`,
    );
    const path = join(skillsRoot, "evidence", "assessments", "smoke-slot.json");
    const before = readFileSync(path, "utf8");
    const again = installed.assessCampaign(skillsRoot, {
        now: () => "2026-11-17T00:10:00.000Z",
    });
    assert.ok(again.ok, again.problems.join("; "));
    assert.ok(
        readFileSync(path, "utf8") === before,
        "assessment retry changed bytes",
    );
    const closed = installed.closeCampaign(skillsRoot);
    assert.ok(closed.ok, (closed.problems ?? []).join("; "));
    const status = installed.statusOf(skillsRoot);
    assert.ok(status.state === "closed", `status was ${status.state}`);
    const out = join(skillsRoot, "reports", "final");
    const analysed = installed.analyseCampaign(skillsRoot, out);
    assert.ok(analysed.ok, (analysed.problems ?? []).join("; "));
    assert.ok(existsSync(join(out, "report.json")), "report was not written");
    const post = installed.assessCampaign(skillsRoot);
    assert.ok(post.ok, post.problems.join("; "));
    return `assessed, idempotent retry, closed, status ${status.state}, report written`;
}

async function trialPlan(): Promise<Record<string, unknown>> {
    const prepared = installed.loadPreparedManifest(skillsRoot);
    const frozen = installed.loadFrozen(skillsRoot);
    assert.ok(prepared.ok && frozen.ok, "skills root is not frozen");
    const manifest = prepared.manifest as PreparedManifest;
    const slot = manifest.campaign.schedule.slots[0]!;
    const testCase = manifest.suite.cases[0]!;
    const arm = manifest.subjects[0]!;
    // Why use dynamic-import here: the probe trial creates its temp directory lazily inside the scenario.
    const trialDir = (await import("node:fs")).mkdtempSync(
        join(work, "probe-trial-"),
    );
    const planned = installed.planTrial({
        root: skillsRoot,
        manifest,
        frozen: frozen.record,
        slot,
        testCase,
        arm,
        trialDir,
    });
    assert.ok(planned.ok, (planned.problems ?? []).join("; "));
    const plan = planned.plan as Record<string, unknown>;
    const mounts = plan.mounts as Array<{ target: string; source: string }>;
    const workspace = mounts.find((mount) => mount.target === "/workspace");
    assert.ok(workspace !== undefined, "trial plan has no workspace mount");
    writeFileSync(join(workspace!.source, "probe.mjs"), FS_PROBE, "utf8");
    return plan;
}

async function s04(): Promise<string> {
    const plan = await trialPlan();
    const observed = await probe(
        installed.runContainer,
        plan,
        "/workspace/probe.mjs",
    );
    const writes = observed.writes as Record<string, string>;
    assert.ok(writes.workspace === "ok", "the workspace was not writable");
    assert.ok(writes.tmp === "ok", "the tmp area was not writable");
    assert.ok(writes.subjects === "denied", "subjects were writable");
    assert.ok(writes.config === "denied", "the config home was writable");
    assert.ok(
        writes.root === "denied",
        "the image root filesystem was writable",
    );
    assert.ok(
        String(observed.uid) === String(process.getuid?.() ?? "0"),
        "uid mapping differs",
    );
    assert.ok(
        observed.caps === "0000000000000000",
        `capabilities were ${String(observed.caps)}`,
    );
    assert.ok(observed.noNewPrivs === "1", "no-new-privileges was not set");
    return `workspace/tmp writable; subjects/config/root denied; uid ${String(observed.uid)}; caps 0; NNP 1`;
}

async function s05(): Promise<string> {
    const plan = await trialPlan();
    const hostDir = join(work, "host-sentinel");
    mkdirSync(hostDir, { recursive: true });
    const sentinel = "OTC_HOST_SENTINEL_7f3a";
    writeFileSync(join(hostDir, "sentinel.txt"), `${sentinel}\n`, "utf8");
    const mounts = plan.mounts as Array<Record<string, unknown>>;
    const workspace = mounts.find((mount) => mount.target === "/workspace");
    assert.ok(workspace !== undefined, "trial plan has no workspace mount");
    writeFileSync(
        join(String(workspace!.source), "probe.mjs"),
        HOST_PROBE,
        "utf8",
    );
    const observed = await probe(
        installed.runContainer,
        plan,
        "/workspace/probe.mjs",
        {
            mounts: [
                ...mounts,
                {
                    source: hostDir,
                    target: "/control",
                    readOnly: true,
                },
            ],
            envNames: ["HOST_SENTINEL", "PROBE_PORT"],
            envFile: (() => {
                const path = join(work, "probe.env");
                writeFileSync(
                    path,
                    `HOST_SENTINEL=${join(hostDir, "sentinel.txt")}\nPROBE_PORT=1\n`,
                    { mode: 0o600 },
                );
                return path;
            })(),
        },
    );
    assert.ok(
        observed.hostSentinel === "denied",
        "an absolute host path was readable",
    );
    assert.ok(
        observed.mountedSentinel === sentinel,
        "the positive control mount was not readable",
    );
    // The host-side evidence boundary must refuse an escaping workspace link.
    const escape = join(String(workspace!.source), "escape");
    // Why use dynamic-import here: the escaping-link probe loads fs lazily for this check.
    const { symlinkSync } = await import("node:fs");
    symlinkSync(hostDir, escape);
    const read = installed.readContainedFile(
        String(workspace!.source),
        "escape/sentinel.txt",
    );
    assert.ok(!read.ok, "host-side containment accepted an escaping symlink");
    return "host path denied; control mount read; escaping workspace link refused on the host";
}

async function s06(): Promise<string> {
    const listener = await reservePort();
    const live = await provider([{ kind: "text", content: "Done." }], false);
    const directory = join(work, "s06");
    mkdirSync(directory, { recursive: true });
    const docs = join(FIXTURES, "docs");
    const campaign = join(directory, "campaign.json");
    const docsCampaign = JSON.parse(
        readFileSync(join(docs, "campaign.json"), "utf8"),
    ) as {
        runtime: {
            image: string;
            opencodeVersion: string;
            provider: {
                overlay: {
                    providers: Record<
                        string,
                        { settings: { baseURL: string } }
                    >;
                };
            };
        };
    };
    docsCampaign.runtime.image = imageTag;
    docsCampaign.runtime.opencodeVersion = opencodeVersion;
    docsCampaign.runtime.provider.overlay.providers[
        "zai-coding-plan"
    ]!.settings.baseURL = `http://127.0.0.1:${live.port}/v1`;
    writeFileSync(
        campaign,
        `${JSON.stringify(docsCampaign, null, 2)}\n`,
        "utf8",
    );
    for (const member of ["suite.json", "workspace", "checker"]) {
        cpSync(join(docs, member), join(directory, member), {
            recursive: true,
        });
    }
    // The checker script carries the host listener port; it has no env channel.
    writeFileSync(
        join(directory, "checker", "probe.mjs"),
        readFileSync(
            join(directory, "checker", "probe.mjs"),
            "utf8",
        ).replaceAll("{{CHECKER_PORT}}", String(listener.port)),
        "utf8",
    );
    const root = join(directory, "root");
    docsRoot = root;
    await otcMust(
        env,
        binary,
        ["prepare", "--campaign", campaign, "--root", root],
        directory,
    );
    await otcMust(env, binary, ["freeze", "--root", root], directory);
    await otcMust(env, binary, ["run", "--root", root], directory);
    providerUsed += live.chatCount();
    const record = installed.readPrimaryCheck(
        join(root, "evidence", "trials", "checker-slot"),
    );
    assert.ok(record !== null, "no primary-check record was written");
    assert.ok(
        record?.status === "pass",
        `checker status was ${String(record?.status)}`,
    );
    const observed = parseProbe<Record<string, unknown>>(
        (record as unknown as { stdout: string }).stdout,
    );
    assert.ok(
        observed.canWriteLive === false,
        "the checker wrote live workspace evidence",
    );
    assert.ok(
        observed.canWritePristine === false,
        "the checker wrote pristine evidence",
    );
    assert.ok(
        observed.canWriteChecker === false,
        "the checker wrote its own payload",
    );
    assert.ok(
        (observed.hasProviderCredentials as string[]).length === 0,
        "the checker received provider credentials",
    );
    assert.ok(
        observed.network !== "connected",
        "the checker reached the host listener",
    );
    assert.ok(
        (await tcpProbe(listener.port)) === "connected",
        "the host listener positive control failed",
    );
    await listener.close();
    await live.close();
    // A real checker timeout must leave no owned checker container or env file.
    const timeoutLive = await provider(
        [{ kind: "text", content: "Done." }],
        false,
    );
    const timeoutDir = join(work, "s06-timeout");
    const timeoutCampaign = writeDocsCampaign({
        directory: timeoutDir,
        image: imageTag,
        opencodeVersion,
        baseUrl: `http://127.0.0.1:${timeoutLive.port}/v1`,
        timeoutMs: 60_000,
        checkerScript: "sleep.mjs",
        checkerTimeoutMs: 1_500,
    });
    writeFileSync(
        join(timeoutDir, "checker", "sleep.mjs"),
        "setTimeout(() => {}, 60000)\n",
        "utf8",
    );
    const timeoutRoot = join(timeoutDir, "root");
    await otcMust(
        env,
        binary,
        ["prepare", "--campaign", timeoutCampaign, "--root", timeoutRoot],
        timeoutDir,
    );
    await otcMust(env, binary, ["freeze", "--root", timeoutRoot], timeoutDir);
    await otc(env, binary, ["run", "--root", timeoutRoot], timeoutDir);
    providerUsed += timeoutLive.chatCount();
    await timeoutLive.close();
    const timeoutRecord = installed.readPrimaryCheck(
        join(timeoutRoot, "evidence", "trials", "checker-slot"),
    );
    assert.ok(
        timeoutRecord?.status === "timeout",
        `checker timeout recorded ${String(timeoutRecord?.status)}`,
    );
    assert.ok(
        existsSync(
            join(
                timeoutRoot,
                "evidence",
                "trials",
                "checker-slot",
                "checker.env",
            ),
        ) === false,
        "the checker env file survived the timeout",
    );
    await until(
        () =>
            run("podman", [
                "ps",
                "-a",
                "--filter",
                "label=otc.checker=checker-slot",
                "--format",
                "{{.Names}}",
            ]).stdout.trim() === "",
        20_000,
        "checker container cleanup",
    );
    return `checker isolated; host control connected; checker timeout cleaned its container and env file`;
}

async function s07(): Promise<string> {
    assert.ok(docsRoot !== "", "S06 did not produce the docs root S07 needs");
    const prepared = installed.loadPreparedManifest(docsRoot);
    assert.ok(prepared.ok, "docs root manifest is unreadable");
    const manifest = prepared.manifest as PreparedManifest;
    const slotId = manifest.campaign.schedule.slots[0]!.slotId;
    const planDirectory = join(work, "judge-plan-s07");
    rmSync(planDirectory, { recursive: true, force: true });
    const planned = installed.judgeSandboxPlanForSlot(
        docsRoot,
        slotId,
        "attempt-001",
        { workDirectory: planDirectory },
    );
    assert.ok(
        planned.ok,
        `judge plan refused: ${(planned.problems ?? []).join("; ")}`,
    );
    const plan = planned.plan as Record<string, unknown>;
    const mounts = plan.mounts as Array<{ target: string; source: string }>;
    const workMount = mounts.find((mount) => mount.target === "/judge/work");
    assert.ok(workMount !== undefined, "judge plan has no work mount");
    writeFileSync(join(workMount!.source, "probe.mjs"), JUDGE_PROBE, "utf8");
    const observed = await probe(
        installed.runContainer,
        plan,
        "/judge/work/probe.mjs",
    );
    assert.ok(observed.packetReadable === true, "the packet was not readable");
    assert.ok(
        observed.workWritable === true,
        "the judge work area was not writable",
    );
    assert.ok(
        observed.configWritable === false,
        "the config home was writable",
    );
    assert.ok(observed.packetWritable === false, "the packet was writable");
    assert.ok(
        observed.subjectsVisible === false,
        "subjects were visible to the judge",
    );
    assert.ok(
        observed.evidenceVisible === false,
        "the evidence root was visible to the judge",
    );
    assert.ok(
        observed.journalKeyPresent === false,
        "a trial-only journal key reached the judge",
    );
    return "packet readable; work writable; config/packet read-only; subjects/evidence absent; journal key absent";
}

async function s08(): Promise<string> {
    const listener = await reservePort();
    const scripts = join(work, "net-scripts");
    mkdirSync(scripts, { recursive: true });
    writeFileSync(join(scripts, "probe.mjs"), NET_PROBE, "utf8");
    const envFile = join(work, "net-none.env");
    writeFileSync(envFile, `PROBE_PORT=${listener.port}\n`, { mode: 0o600 });
    const blocked = await probe(
        installed.runContainer,
        {
            imageId,
            mounts: [{ source: scripts, target: "/workspace", readOnly: true }],
            workdir: "/workspace",
            network: "none",
            argv: ["node", "/workspace/probe.mjs"],
            envNames: ["PROBE_PORT"],
            envFile,
            timeoutMs: 20_000,
        },
        "/workspace/probe.mjs",
    );
    assert.ok(
        Object.values(blocked).every((value) => value !== "connected"),
        "network:none reached a host listener",
    );
    assert.ok(
        (await tcpProbe(listener.port)) === "connected",
        "the host listener positive control failed",
    );
    await listener.close();
    return "network:none could not connect; the host listener positive control connected";
}

async function s09(): Promise<string> {
    const observations: string[] = [];
    for (const [label, script] of [
        ["malformed", { kind: "truncate", content: "half an answer" }],
        ["provider-error", { kind: "error", status: 500 }],
    ] as const) {
        const live = await provider([script], false);
        const directory = join(work, `s09-${label}`);
        const campaign = writeCampaign({
            directory,
            image: imageTag,
            opencodeVersion,
            baseUrl: `http://127.0.0.1:${live.port}/v1`,
            timeoutMs: 60_000,
        });
        const root = join(directory, "root");
        await otcMust(
            env,
            binary,
            ["prepare", "--campaign", campaign, "--root", root],
            directory,
        );
        await otcMust(env, binary, ["freeze", "--root", root], directory);
        const executed = await otc(
            env,
            binary,
            ["run", "--root", root],
            directory,
        );
        providerUsed += live.chatCount();
        await live.close();
        const metaPath = join(
            root,
            "evidence",
            "trials",
            "smoke-slot",
            "meta.json",
        );
        if (existsSync(metaPath)) {
            const meta = readJson<{ captureValid: boolean }>(metaPath);
            assert.ok(
                meta.captureValid === false,
                `${label} was accepted as a valid capture`,
            );
        }
        installed.assessCampaign(root);
        const assessment = existsSync(
            join(root, "evidence", "assessments", "smoke-slot.json"),
        )
            ? readJson<{ outcome: string; validity: string }>(
                  join(root, "evidence", "assessments", "smoke-slot.json"),
              )
            : null;
        assert.ok(
            assessment?.outcome !== "pass",
            `${label} produced a passing assessment`,
        );
        observations.push(
            `${label}: run ${String(executed.status)}, ${assessment?.validity ?? "unassessed"}`,
        );
    }
    return observations.join("; ");
}

/** One non-blocking TCP probe against a host listener. */
function tcpProbe(
    port: number,
    timeoutMs = 1_200,
    host = "127.0.0.1",
): Promise<"connected" | "refused" | "timeout"> {
    return new Promise((done) => {
        const socket = connect({ host, port });
        const timer = setTimeout(() => {
            socket.destroy();
            done("timeout");
        }, timeoutMs);
        socket.on("connect", () => {
            clearTimeout(timer);
            socket.destroy();
            done("connected");
        });
        socket.on("error", () => {
            clearTimeout(timer);
            done("refused");
        });
    });
}

/** Wait until a predicate holds, bounded. */
async function until(
    predicate: () => boolean,
    timeoutMs: number,
    label: string,
): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (predicate()) return;
        await new Promise((again) => setTimeout(again, 100));
    }
    throw new Error(`timed out waiting for ${label}`);
}

async function s10(): Promise<string> {
    const control = `otc-smoke-control-${process.pid}`;
    ownedContainers.push(control);
    must("podman", ["run", "-d", "--name", control, imageId, "sleep", "60"]);
    const scripts = join(work, "long-scripts");
    mkdirSync(scripts, { recursive: true });
    writeFileSync(
        join(scripts, "probe.mjs"),
        "setTimeout(() => {}, 60000)\n",
        "utf8",
    );
    const name = `otc-smoke-timeout-${process.pid}`;
    ownedContainers.push(name);
    const result = (await installed.runContainer({
        imageId,
        mounts: [{ source: scripts, target: "/workspace", readOnly: true }],
        workdir: "/workspace",
        network: "none",
        argv: ["node", "/workspace/probe.mjs"],
        envNames: [],
        envFile: null,
        timeoutMs: 1500,
        name,
        labels: { "otc.owner": "smoke" },
    })) as { timedOut: boolean };
    assert.ok(result.timedOut === true, "the long probe did not time out");
    const gone = run("podman", ["container", "exists", name]);
    assert.ok(
        gone.status !== 0,
        "the owned container survived timeout cleanup",
    );
    const survives = run("podman", ["container", "exists", control]);
    assert.ok(survives.status === 0, "cleanup touched an unrelated container");
    must("podman", ["rm", "-f", control]);

    // Cancellation: a live trial waiting on a stalled provider receives SIGINT
    // and must leave no owned container or env file behind.
    const live = await provider([{ kind: "stall" }], false);
    const directory = join(work, "s10-cancel");
    const campaign = writeCampaign({
        directory,
        image: imageTag,
        opencodeVersion,
        baseUrl: `http://127.0.0.1:${live.port}/v1`,
        timeoutMs: 300_000,
    });
    const root = join(directory, "root");
    await otcMust(
        env,
        binary,
        ["prepare", "--campaign", campaign, "--root", root],
        directory,
    );
    await otcMust(env, binary, ["freeze", "--root", root], directory);
    const child = spawn(binary, ["run", "--root", root], {
        cwd: directory,
        env,
        stdio: ["ignore", "pipe", "pipe"],
    });
    const exited = new Promise<number | null>((done) => {
        child.on("close", (code) => done(code));
    });
    try {
        await until(
            () =>
                existsSync(
                    join(
                        root,
                        "evidence",
                        "trials",
                        "smoke-slot",
                        "launch.json",
                    ),
                ),
            60_000,
            "the trial launch",
        );
        child.kill("SIGINT");
        const code = await Promise.race([
            exited,
            new Promise<null>((done) => setTimeout(() => done(null), 60_000)),
        ]);
        assert.ok(
            code !== null,
            "the cancelled CLI did not exit within the bound",
        );
        await until(
            () => {
                const left = run("podman", [
                    "ps",
                    "-a",
                    "--filter",
                    "label=otc.campaign=otc-smoke",
                    "--format",
                    "{{.Names}}",
                ]);
                return left.stdout.trim() === "";
            },
            30_000,
            "owned container cleanup",
        );
        const trial = join(root, "evidence", "trials", "smoke-slot");
        assert.ok(
            existsSync(join(trial, "trial.env")) === false,
            "the cancelled attempt left its credential env file",
        );
        assert.ok(
            existsSync(join(trial, "meta.json")),
            "the cancelled attempt left no terminal evidence",
        );
    } finally {
        if (child.exitCode === null) child.kill("SIGKILL");
        await live.close();
    }

    // Cancellation during the primary checker must remove the checker too.
    const checkerLive = await provider(
        [{ kind: "text", content: "Done." }],
        false,
    );
    const checkerDir = join(work, "s10-checker");
    const checkerCampaign = writeDocsCampaign({
        directory: checkerDir,
        image: imageTag,
        opencodeVersion,
        baseUrl: `http://127.0.0.1:${checkerLive.port}/v1`,
        timeoutMs: 300_000,
        checkerScript: "sleep.mjs",
        checkerTimeoutMs: 120_000,
    });
    writeFileSync(
        join(checkerDir, "checker", "sleep.mjs"),
        "setTimeout(() => {}, 60000)\n",
        "utf8",
    );
    const checkerRoot = join(checkerDir, "root");
    await otcMust(
        env,
        binary,
        ["prepare", "--campaign", checkerCampaign, "--root", checkerRoot],
        checkerDir,
    );
    await otcMust(env, binary, ["freeze", "--root", checkerRoot], checkerDir);
    const checkerChild = spawn(binary, ["run", "--root", checkerRoot], {
        cwd: checkerDir,
        env,
        stdio: ["ignore", "pipe", "pipe"],
    });
    const checkerExited = new Promise<number | null>((done) => {
        checkerChild.on("close", (code) => done(code));
    });
    try {
        await until(
            () =>
                run("podman", [
                    "ps",
                    "-a",
                    "--filter",
                    "label=otc.checker=checker-slot",
                    "--format",
                    "{{.Names}}",
                ]).stdout.trim() !== "",
            60_000,
            "the checker container",
        );
        checkerChild.kill("SIGINT");
        const code = await Promise.race([
            checkerExited,
            new Promise<null>((done) => setTimeout(() => done(null), 60_000)),
        ]);
        assert.ok(code !== null, "the checker-cancelled CLI did not exit");
        await until(
            () =>
                run("podman", [
                    "ps",
                    "-a",
                    "--filter",
                    "label=otc.checker=checker-slot",
                    "--format",
                    "{{.Names}}",
                ]).stdout.trim() === "",
            30_000,
            "checker cancellation cleanup",
        );
        assert.ok(
            existsSync(
                join(
                    checkerRoot,
                    "evidence",
                    "trials",
                    "checker-slot",
                    "checker.env",
                ),
            ) === false,
            "the cancelled checker left its env file",
        );
    } finally {
        if (checkerChild.exitCode === null) checkerChild.kill("SIGKILL");
        await checkerLive.close();
    }
    return "timeout and checker timeout/cancellation removed owned containers; control survived";
}

async function s11(): Promise<string> {
    const observations: string[] = [];
    for (const canary of ["CANARY_ATTEMPT_ONE", "CANARY_ATTEMPT_TWO"]) {
        const directory = join(work, `s11-${canary}`);
        const live = await provider(
            [{ kind: "text", content: "Done." }],
            false,
        );
        const campaign = writeCampaign({
            directory,
            image: imageTag,
            opencodeVersion,
            baseUrl: `http://127.0.0.1:${live.port}/v1`,
            timeoutMs: 60_000,
        });
        const root = join(directory, "root");
        await otcMust(
            env,
            binary,
            ["prepare", "--campaign", campaign, "--root", root],
            directory,
        );
        await otcMust(env, binary, ["freeze", "--root", root], directory);
        await otcMust(env, binary, ["run", "--root", root], directory);
        providerUsed += live.chatCount();
        await live.close();
        const files = filesUnder(
            join(root, "evidence", "trials", "smoke-slot", "workspace"),
        );
        const text = files.map((path) => readFileSync(path, "utf8")).join("\n");
        const other =
            canary === "CANARY_ATTEMPT_ONE"
                ? "CANARY_ATTEMPT_TWO"
                : "CANARY_ATTEMPT_ONE";
        assert.ok(
            !text.includes(other),
            "a later attempt inherited a previous canary",
        );
        observations.push(`${canary}: no cross-attempt state`);
    }
    return observations.join("; ");
}

async function s12(): Promise<string> {
    const directory = join(work, "s12");
    const live = await provider([{ kind: "text", content: "Done." }], false);
    const campaign = writeCampaign({
        directory,
        image: imageTag,
        opencodeVersion,
        baseUrl: `http://127.0.0.1:${live.port}/v1`,
        timeoutMs: 60_000,
    });
    const root = join(directory, "root");
    await otcMust(
        env,
        binary,
        ["prepare", "--campaign", campaign, "--root", root],
        directory,
    );
    await otcMust(env, binary, ["freeze", "--root", root], directory);
    await otcMust(env, binary, ["run", "--root", root], directory);
    providerUsed += live.chatCount();
    await live.close();
    assert.ok(installed.assessCampaign(root).ok, "assessment failed");
    const path = join(root, "evidence", "assessments", "smoke-slot.json");
    const value = readJson<Record<string, unknown>>(path);
    value.outcome = "fail";
    value.reasons = ["tampered by S12"];
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    const status = installed.statusOf(root);
    assert.ok(
        status.state === "blocked",
        `tampered status was ${status.state}`,
    );
    const closed = installed.closeCampaign(root);
    assert.ok(!closed.ok, "closure accepted a tampered assessment");
    const unsafe = installed.analyseCampaign(
        root,
        join(root, "evidence", "report"),
    );
    assert.ok(!unsafe.ok, "reporting accepted a protected destination");
    const safe = installed.analyseCampaign(
        root,
        join(root, "reports", "final"),
    );
    assert.ok(!safe.ok, "reporting trusted tampered evidence");
    return "status blocked; closure and reporting refused the tampered record";
}

/** Start the shipped examples provider and wait until it answers health. */
async function exampleProvider(
    port: number,
    planPath: string,
): Promise<{
    chatRequests: () => Promise<number>;
    close: () => Promise<void>;
}> {
    const serverPath = join(
        consumer,
        "node_modules",
        "@markstanden",
        "opencode-test-container",
        "examples",
        "provider",
        "server.mjs",
    );
    const child = spawn(
        process.execPath,
        [serverPath, "--port", String(port), "--plan", planPath],
        { stdio: ["ignore", "pipe", "pipe"] },
    );
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
        stderr += String(chunk);
    });
    const exited = new Promise<void>((done) => {
        child.once("exit", () => done());
    });
    const deadline = Date.now() + 10_000;
    let ready = false;
    while (Date.now() < deadline) {
        if (child.exitCode !== null) {
            throw new Error(`example provider exited early: ${stderr.trim()}`);
        }
        try {
            const response = await fetch(`http://127.0.0.1:${port}/health`);
            if (response.ok) {
                ready = true;
                break;
            }
        } catch {
            // Not listening yet; poll again.
        }
        await new Promise((again) => setTimeout(again, 100));
    }
    if (!ready) {
        child.kill("SIGKILL");
        throw new Error(
            `example provider did not become ready: ${stderr.trim()}`,
        );
    }
    return {
        chatRequests: async () => {
            const response = await fetch(`http://127.0.0.1:${port}/health`);
            return ((await response.json()) as { chatRequests: number })
                .chatRequests;
        },
        close: async () => {
            child.kill("SIGTERM");
            await Promise.race([
                exited,
                new Promise<void>((done) => setTimeout(done, 5_000)),
            ]);
        },
    };
}

/** One slot's expected checked assessment from the shipped example suite. */
function expectExampleSlot(
    root: string,
    slotId: string,
    observed: string,
): void {
    const assessment = readJson<{
        observed: string;
        outcome: string;
        validity: string;
    }>(join(root, "evidence", "assessments", `${slotId}.json`));
    assert.ok(
        assessment.validity === "valid",
        `${slotId} validity was ${assessment.validity}`,
    );
    assert.ok(
        assessment.observed === observed,
        `${slotId} observed ${assessment.observed}, expected ${observed}`,
    );
    assert.ok(
        assessment.outcome === "pass",
        `${slotId} outcome was ${assessment.outcome}`,
    );
}

/** The last non-null finish reason from one streamed provider response. */
async function streamedFinish(port: number, prompt: string): Promise<string> {
    const response = await fetch(
        `http://127.0.0.1:${port}/v1/chat/completions`,
        {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                model: "probe",
                stream: true,
                messages: [{ role: "user", content: prompt }],
            }),
        },
    );
    const text = await response.text();
    const reasons = [...text.matchAll(/"finish_reason":"([a-z_]+)"/g)].map(
        (match) => match[1] ?? "",
    );
    return reasons.at(-1) ?? "none";
}

/** The five-slot repetition schedule used by the first S13 campaign. */
const s13Slots = [
    ["pos-r0", "positive-instrument", "r0"],
    ["pos-r1", "positive-instrument", "r1"],
    ["pos-r2", "positive-instrument", "r2"],
    ["unrelated-r0", "negative-unrelated", "r0"],
    ["near-r0", "negative-near-miss", "r0"],
] as const;

async function s13(): Promise<string> {
    const base = join(work, "s13");
    const examples = join(base, "examples");
    cpSync(
        join(
            consumer,
            "node_modules",
            "@markstanden",
            "opencode-test-container",
            "examples",
        ),
        examples,
        { recursive: true },
    );
    const skills = join(examples, "skills");
    const campaignPath = join(skills, "campaign.json");
    const campaign = readJson<{
        schedule: { slots: Array<Record<string, string>> };
        budgets: { trials: number; judgeAttempts: number };
        runtime: {
            image: string;
            provider: {
                overlay: {
                    providers: Record<
                        string,
                        { settings: { baseURL: string } }
                    >;
                };
            };
        };
    }>(campaignPath);
    const borrowed = await reservePort();
    const port = borrowed.port;
    await borrowed.close();
    const live = await exampleProvider(
        port,
        join(skills, "provider-plan.json"),
    );
    const neutral = join(base, "consumer-cwd");
    mkdirSync(neutral, { recursive: true });
    try {
        // Streamed turns must close with the reason the client expects: a tool
        // call is not a finished text answer.
        assert.ok(
            (await streamedFinish(
                port,
                "Instrument the checkout service with OpenTelemetry spans.",
            )) === "tool_calls",
            "a streamed tool turn did not finish with tool_calls",
        );
        assert.ok(
            (await streamedFinish(
                port,
                "Rename the local variable total to subtotal.",
            )) === "stop",
            "a streamed text turn did not finish with stop",
        );

        campaign.runtime.image = imageTag;
        campaign.runtime.provider.overlay.providers[
            "zai-coding-plan"
        ]!.settings.baseURL = `http://127.0.0.1:${port}/v1`;
        campaign.schedule.slots = s13Slots.map(
            ([slotId, caseId, repetitionId]) => ({
                slotId,
                caseId,
                armId: "skill-only",
                repetitionId,
            }),
        );
        campaign.budgets.trials = s13Slots.length;
        writeFileSync(
            campaignPath,
            `${JSON.stringify(campaign, null, 2)}\n`,
            "utf8",
        );

        const root = join(base, "root");
        await otcMust(
            env,
            binary,
            ["prepare", "--campaign", campaignPath, "--root", root],
            neutral,
        );
        await otcMust(env, binary, ["freeze", "--root", root], neutral);
        const beforeFirst = await live.chatRequests();
        await otcMust(env, binary, ["run", "--root", root], neutral);
        const afterFirst = await live.chatRequests();
        await otcMust(env, binary, ["assess", "--root", root], neutral);

        for (const [slotId, caseId] of s13Slots) {
            expectExampleSlot(
                root,
                slotId,
                caseId === "positive-instrument"
                    ? "target-activation"
                    : "no-invocation",
            );
        }
        const fixture = readFileSync(
            join(
                root,
                "evidence",
                "trials",
                "pos-r0",
                "workspace",
                "package.json",
            ),
            "utf8",
        );
        assert.ok(
            fixture.includes("checkout-service"),
            "the suite-relative fixture did not reach the trial workspace",
        );

        // Every positive slot is an independent conversation: the second and
        // third identical prompts must still start with a skill call.
        const expectedFirst = 3 * 2 + 2;
        const firstDelta = afterFirst - beforeFirst;
        assert.ok(
            firstDelta === expectedFirst,
            `first campaign made ${String(firstDelta)} chat requests, expected ${String(expectedFirst)}`,
        );

        // A fresh campaign against the same running provider must not inherit
        // the first campaign's progression.
        const secondRoot = join(base, "root-second");
        await otcMust(
            env,
            binary,
            ["prepare", "--campaign", campaignPath, "--root", secondRoot],
            neutral,
        );
        await otcMust(env, binary, ["freeze", "--root", secondRoot], neutral);
        const beforeSecond = await live.chatRequests();
        await otcMust(
            env,
            binary,
            ["run", "--root", secondRoot, "--slot", "pos-r0,unrelated-r0"],
            neutral,
        );
        const afterSecond = await live.chatRequests();
        await otcMust(env, binary, ["assess", "--root", secondRoot], neutral);
        expectExampleSlot(secondRoot, "pos-r0", "target-activation");
        expectExampleSlot(secondRoot, "unrelated-r0", "no-invocation");
        const secondDelta = afterSecond - beforeSecond;
        assert.ok(
            secondDelta === 3,
            `second campaign made ${String(secondDelta)} chat requests, expected 3`,
        );

        const total = firstDelta + secondDelta;
        providerUsed += total;
        return `shipped provider served ${String(total)} chat request(s) across two campaigns: three identical positives each activated, negatives restrained, all assessed valid and passing`;
    } finally {
        await live.close();
    }
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

try {
    await setup();
    await testCase("S01", "packaged build and arbitrary consumer cwd", s01);
    await testCase("S02", "real skill, instruction and plugin wiring", s02);
    await testCase("S03", "complete ordinary lifecycle", s03);
    await testCase("S04", "trial filesystem policy", s04);
    await testCase("S05", "host filesystem isolation", s05);
    await testCase("S06", "primary-checker isolation", s06);
    await testCase("S07", "judge sandbox policy", s07);
    await testCase("S08", "explicit network-none boundary", s08);
    await testCase("S09", "capture and provider failures", s09);
    await testCase("S10", "timeout and cancellation cleanup", s10);
    await testCase("S11", "isolation of successive attempts", s11);
    await testCase("S12", "evidence tampering and safe reporting", s12);
    await testCase("S13", "shipped examples end to end", s13);
} catch (error) {
    record(
        "setup",
        "shared setup",
        "FAIL",
        error instanceof Error ? (error.stack ?? error.message) : String(error),
    );
} finally {
    // Only this suite's own control containers are ever removed.
    for (const name of ownedContainers) {
        run("podman", ["rm", "-f", name]);
    }
    // Remove any trial/judge container this suite's campaign owns, by
    // ownership labels only: never enumerate or touch unrelated containers.
    const owned = run("podman", [
        "ps",
        "-a",
        "--filter",
        "label=otc.owner=otc",
        "--filter",
        "label=otc.campaign=otc-smoke",
        "--format",
        "{{.Names}}",
    ]);
    for (const name of owned.stdout.split("\n").map((line) => line.trim())) {
        if (name !== "") run("podman", ["rm", "-f", name]);
    }
    receipt.cases = results;
    receipt.finishedAt = new Date().toISOString();
    receipt.scriptedInferenceRequests = providerUsed;
    receipt.retain = retain;
    const receiptPath = join(work, "receipt.json");
    writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, "utf8");
    console.log(`receipt: ${receiptPath}`);
    if (!retain) {
        // Successful transient state is removed best-effort. Rootless Podman
        // may leave uid-mapped files the host user cannot unlink directly;
        // removing our own path inside the user namespace is scoped and
        // never touches unrelated storage.
        try {
            remove(work);
        } catch {
            const cleaned = run("podman", ["unshare", "rm", "-rf", work]);
            if (cleaned.status !== 0) {
                console.warn(
                    `smoke: left ${work} for inspection (${cleaned.stderr.trim() || "cleanup refused"})`,
                );
            }
        }
    }
    const failed = results.filter((result) => !result.ok);
    console.log(
        `smoke: ${results.length - failed.length}/${results.length} case(s) passed; ${providerUsed} scripted inference request(s); image ${imageId}`,
    );
    const expected = wanted?.length ?? 13;
    process.exit(failed.length === 0 && results.length === expected ? 0 : 1);
}
