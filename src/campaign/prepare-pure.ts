import {
    basenameOfPath,
    dirnameOfPath,
    resolvePath,
} from "../contracts/paths-pure.ts";
import { canonicalJson, sha256Of } from "../contracts/canonical.ts";
import type { Arm, Campaign, CampaignBundle } from "../contracts/types.ts";
import type { PreparedManifest } from "./prepare.ts";

/** Stage one arm's skill declarations, or undefined when absent. */
function stagedSkills(arm: Arm): Arm["skills"] {
    return arm.skills?.map((skill) => ({
        id: skill.id,
        path: `subjects/${arm.armId}/skills/${skill.id}`,
    }));
}

/** Stage one plugin declaration. */
function stagedPlugin(
    armId: string,
    plugin: NonNullable<Arm["plugins"]>[number],
): NonNullable<Arm["plugins"]>[number] {
    return {
        id: plugin.id,
        path: `subjects/${armId}/plugins/${plugin.id}`,
        ...(plugin.include === undefined ? {} : { include: plugin.include }),
        ...(plugin.options === undefined ? {} : { options: plugin.options }),
    };
}

/** Stage one arm's plugin declarations, or undefined when absent. */
function stagedPlugins(arm: Arm): Arm["plugins"] {
    return arm.plugins?.map((plugin) => stagedPlugin(arm.armId, plugin));
}

/** Stage one instruction declaration. */
function stagedInstruction(
    armId: string,
    instruction: NonNullable<Arm["instructions"]>[number],
): NonNullable<Arm["instructions"]>[number] {
    const as = instruction.as ?? "AGENTS.md";
    return {
        id: instruction.id,
        path: `subjects/${armId}/instructions/${instruction.id}/${as}`,
        as,
    };
}

/** Stage one arm's instruction declarations, or undefined when absent. */
function stagedInstructions(arm: Arm): Arm["instructions"] {
    return arm.instructions?.map((instruction) =>
        stagedInstruction(arm.armId, instruction),
    );
}

/** A campaign arm with its source paths replaced by staged identities. */
function stagedArm(arm: Arm): Arm {
    const staged: Arm = { armId: arm.armId };
    const skills = stagedSkills(arm);
    if (skills !== undefined) staged.skills = skills;
    const plugins = stagedPlugins(arm);
    if (plugins !== undefined) staged.plugins = plugins;
    const instructions = stagedInstructions(arm);
    if (instructions !== undefined) staged.instructions = instructions;
    return staged;
}

/**
 * A campaign with source paths erased: identities are staged content, not the
 * developer's checkout paths.
 * @param bundle The validated campaign and suite.
 * @returns The normalised campaign stored in the manifest.
 */
export function normaliseCampaign(bundle: CampaignBundle): Campaign {
    const campaign: Campaign = {
        schemaVersion: 1,
        campaignId: bundle.campaign.campaignId,
        suite: {
            path: "suite.json",
            ...(bundle.declaredSuiteSha256 === null
                ? {}
                : { sha256: bundle.declaredSuiteSha256 }),
        },
        subjects: bundle.campaign.subjects.map(stagedArm),
        schedule: bundle.campaign.schedule,
        runtime: bundle.campaign.runtime,
        budgets: bundle.campaign.budgets,
        assessment: bundle.campaign.assessment,
    };
    if (bundle.campaign.permissions !== undefined) {
        campaign.permissions = bundle.campaign.permissions;
    }
    if (bundle.campaign.stopOnFirstFailure !== undefined) {
        campaign.stopOnFirstFailure = bundle.campaign.stopOnFirstFailure;
    }
    if (bundle.campaign.stopPolicy !== undefined) {
        campaign.stopPolicy = bundle.campaign.stopPolicy;
    }
    return campaign;
}

/** The hash of a prepared manifest's canonical content. */
export function manifestSha256(manifest: PreparedManifest): string {
    return sha256Of(manifest);
}

/** The canonical text of a prepared manifest, for receipts and displays. */
export function manifestText(manifest: PreparedManifest): string {
    return canonicalJson(manifest);
}

/** A human-readable staging summary. */
export function prepareSummary(manifest: PreparedManifest): string {
    return [
        `campaign ${manifest.campaignId} (suite ${manifest.suiteId})`,
        `${manifest.subjects.length} arm(s), ${manifest.cases.length} case(s)`,
        `manifest ${manifestSha256(manifest)}`,
    ].join("\n");
}

/** A path's basename, used in diagnostics without exposing an absolute path. */
export function displayPath(path: string): string {
    return basenameOfPath(path);
}

/**
 * The collision refusal for one staged target, or null when it is free.
 * @param reserved The targets already staged in this arm.
 * @param target The target path to reserve.
 * @param armId The arm that declares it.
 * @param id The subject id.
 * @returns The refusal, or null when the target can be staged.
 */
export function reserveRefusal(
    reserved: ReadonlySet<string>,
    target: string,
    armId: string,
    id: string,
): string | null {
    return reserved.has(target)
        ? `arm ${armId} has colliding subject ${id}`
        : null;
}

/** The subject documents declared by every arm. */
export function subjectInputs(bundle: CampaignBundle): string[] {
    const campaignDir = dirnameOfPath(bundle.campaignPath);
    return bundle.campaign.subjects.flatMap((arm) => [
        ...[...(arm.skills ?? []), ...(arm.plugins ?? [])].map((subject) =>
            resolvePath(campaignDir, subject.path),
        ),
        ...(arm.instructions ?? []).map((instruction) =>
            resolvePath(campaignDir, instruction.path),
        ),
    ]);
}

/** The suite-relative fixtures and checkers declared by every case. */
export function caseInputs(bundle: CampaignBundle): string[] {
    const suiteDir = dirnameOfPath(bundle.suitePath);
    return bundle.suite.cases.flatMap((testCase) => [
        ...(testCase.fixture === undefined
            ? []
            : [resolvePath(suiteDir, testCase.fixture)]),
        ...(testCase.kind === "docs-task" && testCase.primaryCheck !== undefined
            ? [resolvePath(suiteDir, testCase.primaryCheck.directory)]
            : []),
    ]);
}
