/**
 * Pure packet lake observations.
 *
 * Reading the pristine and live workspaces stays in `packet.ts`; this module
 * feeds the supplied lake reader and turns the observed changes into the
 * reported state.
 */
import { docChanges, type LakeDocument } from "./campaign.ts";
import type { DocState } from "./scoring.ts";
import type { LakeReader } from "./packet.ts";

/** The observed pristine/live lakes and their change, from one read per side. */
export interface LakeObservation {
    /** The pristine documents. */
    before: LakeDocument[];
    /** The live documents. */
    after: LakeDocument[];
    /** The change between them. */
    change: ReturnType<typeof docChanges>;
}

/**
 * Observe each side of one lake exactly once and derive the change from those
 * same collections. A caller that needs both the packet and the mutation state
 * therefore cannot mix two observations of the same side.
 * @param pristine The pristine workspace root.
 * @param live The live workspace root.
 * @param lakeRoot The lake path within each workspace.
 * @param readLakes The contained lake reader.
 * @returns The observation, or every unreadable side.
 */
export function observeLakes(
    pristine: string,
    live: string,
    lakeRoot: string,
    readLakes: LakeReader,
): { ok: true; value: LakeObservation } | { ok: false; problems: string[] } {
    const beforeDocs = readLakes(pristine, lakeRoot);
    const afterDocs = readLakes(live, lakeRoot);
    if (!beforeDocs.ok) {
        return {
            ok: false,
            problems: [`pristine lake ${lakeRoot}: ${beforeDocs.problem}`],
        };
    }
    if (!afterDocs.ok) {
        return {
            ok: false,
            problems: [`live lake ${lakeRoot}: ${afterDocs.problem}`],
        };
    }
    return {
        ok: true,
        value: {
            before: beforeDocs.documents,
            after: afterDocs.documents,
            change: docChanges(beforeDocs.documents, afterDocs.documents),
        },
    };
}

/** The reported mutation state for one observed change. */
export function stateOfChange(change: ReturnType<typeof docChanges>): DocState {
    return {
        documentsChanged: change.documentsChanged,
        createdPaths: change.createdPaths,
        modifiedPaths: change.modifiedPaths,
    };
}
