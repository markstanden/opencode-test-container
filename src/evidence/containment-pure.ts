/**
 * Pure containment-entry classification.
 *
 * Filesystem walking, symlink resolution and contained reads stay in
 * `containment.ts`; this module classifies an already-observed stat object.
 */

/** The minimal stat shape needed to classify a contained entry. */
export interface EntryStat {
    /** Whether the object is a directory. */
    isDirectory(): boolean;
    /** Whether the object is a regular file. */
    isFile(): boolean;
}

/** Classify one existing object for the final path component. */
export function kindOf(stat: EntryStat): "file" | "directory" | "special" {
    if (stat.isDirectory()) return "directory";
    return stat.isFile() ? "file" : "special";
}
