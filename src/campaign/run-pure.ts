import { sha256Of } from "../contracts/canonical.ts";
import type { LaunchReceipt } from "./run.ts";

/** The canonical identity of a trial's immutable launch receipt. */
export function launchSha256(launch: LaunchReceipt): string {
    return sha256Of(launch);
}
