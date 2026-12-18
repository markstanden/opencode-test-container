/**
 * Evidence path adapters: the one canonicalising read over the pure layout in
 * {@link ./paths-pure.ts}.
 */
import { existsSync, realpathSync } from "../adapters/fs.ts";
import { basename, dirname, join, resolve } from "node:path";

export {
    admissionLockPath,
    assessmentPath,
    assessmentsRoot,
    claimsDirectory,
    claimsRoot,
    evidenceRoot,
    judgeAttemptDirectory,
    judgeDirectory,
    judgeRoot,
    ledgerPath,
    packetPath,
    pathWithin,
    relativeWithin,
    selectionPath,
    trialDirectory,
    trialsRoot,
} from "./paths-pure.ts";

/**
 * Resolve a path through its existing ancestors, so a destination that does
 * not exist yet still has its symlinked parents resolved.
 * @param path The proposed path.
 * @returns The canonical path.
 */
export function canonicalPath(path: string): string {
    let ancestor = resolve(path);
    const tail: string[] = [];
    while (!existsSync(ancestor)) {
        tail.unshift(basename(ancestor));
        ancestor = dirname(ancestor);
    }
    let resolved: string;
    try {
        resolved = realpathSync(ancestor);
    } catch {
        resolved = ancestor;
    }
    return join(resolved, ...tail);
}
