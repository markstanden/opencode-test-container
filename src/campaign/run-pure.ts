import {
    captureProblems,
    type DecodedTrail,
} from "../adapters/opencode/events.ts";
import type { CommandResult } from "../adapters/process.ts";
import type { Arm, Campaign, Slot } from "../contracts/types.ts";
import { sha256Of } from "../contracts/canonical.ts";
import type { PreparedManifest, StagedArm } from "./prepare.ts";
import type { LaunchReceipt, SlotOutcome, TrialMeta } from "./run.ts";

/** The canonical identity of a trial's immutable launch receipt. */
export function launchSha256(launch: LaunchReceipt): string {
    return sha256Of(launch);
}

/** Find one schedule slot by id. */
export function slotOf(campaign: Campaign, slotId: string): Slot | undefined {
    return campaign.schedule.slots.find((slot) => slot.slotId === slotId);
}

/** Find one staged arm by id. */
export function armOf(
    manifest: PreparedManifest,
    armId: string,
): StagedArm | undefined {
    return manifest.subjects.find((arm) => arm.armId === armId);
}

/** A staged arm in the normalised campaign form. */
export function campaignArm(
    campaign: Campaign,
    armId: string,
): Arm | undefined {
    return campaign.subjects.find((arm) => arm.armId === armId);
}

/** Capture integrity problems from one completed container result. */
export function captureIntegrity(
    result: CommandResult,
    trail: DecodedTrail,
): string[] {
    const integrity = captureProblems(trail);
    if (result.status !== 0) {
        integrity.push(`container exited ${String(result.status)}`);
    }
    if (result.timedOut) integrity.push("container timed out");
    if (result.error !== null) {
        integrity.push(`container error: ${result.error}`);
    }
    return integrity;
}

/** Resolve the selected slots, refusing an unknown selector. */
export function selectedSlots(
    campaign: Campaign,
    slotIds: readonly string[] | undefined,
): Slot[] {
    if (slotIds === undefined) return campaign.schedule.slots;
    return slotIds.map((slotId) => {
        const found = slotOf(campaign, slotId);
        if (found === undefined) throw new Error(`unknown slotId ${slotId}`);
        return found;
    });
}

/** The capture problems a slot's meta records. */
export function metaProblems(slotId: string, meta: TrialMeta): string[] {
    if (meta.captureValid) return [];
    return [
        `slot ${slotId} capture is invalid: ${meta.captureProblems.join("; ")}`,
    ];
}

/** Whether a cancellation signal is already aborted, without narrowing it. */
export function isAborted(signal: AbortSignal | undefined): boolean {
    return signal !== undefined && signal.aborted;
}

/** The refusal recorded when cancellation stops a slot that never dispatched. */
export function cancelledOutcome(slotId: string): SlotOutcome {
    return {
        ran: false,
        refused: true,
        problems: [
            `slot ${slotId} was cancelled before dispatch; nothing was dispatched`,
        ],
        stop: true,
    };
}
