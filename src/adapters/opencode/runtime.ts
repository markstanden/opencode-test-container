import { mkdirSync, writeFileSync } from "../fs.ts";
import { join } from "node:path";
import type { Arm, Campaign } from "../../contracts/types.ts";
import { opencodeConfig } from "./runtime-pure.ts";

export {
    type OpencodeConfig,
    type PluginEntry,
    environmentFileProblems,
    environmentFileText,
    opencodeConfig,
    opencodeRunArgs,
    providerOverlay,
    sessionEnv,
} from "./runtime-pure.ts";

/**
 * Write the read-only config home for one arm: its OpenCode configuration.
 * Skill bundles are staged into the same tree by the trial runner.
 * @param trialDirectory The trial's private directory.
 * @param campaign The normalised campaign.
 * @param arm The selected arm.
 * @returns The config-home path.
 */
export function writeConfigHome(
    trialDirectory: string,
    campaign: Campaign,
    arm: Arm,
): string {
    const configHome = join(trialDirectory, "config-home");
    const opencode = join(configHome, "opencode");
    mkdirSync(join(opencode, "skills"), { recursive: true });
    writeFileSync(
        join(opencode, "opencode.json"),
        `${JSON.stringify(opencodeConfig(campaign, arm), null, 2)}\n`,
        "utf8",
    );
    return configHome;
}

/**
 * Write the judge's neutral config home: no skills, no plugins, only the
 * judge model route. The judge never sees an arm's staged subjects.
 * @param directory The attempt directory.
 * @param campaign The frozen campaign.
 * @param model The judge model route.
 * @returns The config-home path.
 */
export function writeJudgeConfigHome(
    directory: string,
    campaign: Campaign,
    model: string,
): string {
    const configHome = join(directory, "config-home");
    const opencode = join(configHome, "opencode");
    mkdirSync(opencode, { recursive: true });
    writeFileSync(
        join(opencode, "opencode.json"),
        `${JSON.stringify(
            {
                $schema: "https://opencode.ai/config.json",
                model,
                ...(campaign.permissions === undefined
                    ? {}
                    : { permissions: campaign.permissions }),
            },
            null,
            2,
        )}\n`,
        "utf8",
    );
    return configHome;
}
