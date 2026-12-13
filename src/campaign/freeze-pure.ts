import { join } from "node:path";
import { sha256Of } from "../contracts/canonical.ts";
import type { FreezeIdentity } from "./freeze.ts";

/** The canonical freeze identity, independent of the freeze timestamp. */
export function freezeIdentity(record: FreezeIdentity): string {
    return sha256Of(record);
}

/** Path of the freeze receipt. */
export function frozenPath(root: string): string {
    return join(root, "prepare", "frozen.json");
}
