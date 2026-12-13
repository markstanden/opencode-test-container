import {
    parseRecoveryPolicy,
    type RecoveryPolicy,
} from "../evaluators/docs/recovery-pure.ts";
import type { PreparedManifest } from "./prepare.ts";

/** The registered recovery policy, or a parse refusal. */
export function policyOf(
    manifest: PreparedManifest,
):
    | { ok: true; policy: RecoveryPolicy | null }
    | { ok: false; problems: string[] } {
    const declared = manifest.campaign.assessment.recovery;
    if (declared === undefined) return { ok: true, policy: null };
    const parsed = parseRecoveryPolicy(declared);
    return parsed.ok
        ? { ok: true, policy: parsed.policy }
        : { ok: false, problems: parsed.problems };
}
